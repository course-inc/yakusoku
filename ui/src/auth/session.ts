import {
  authenticateWithCognito,
  type CognitoPasswordResult,
  CognitoRequestError,
  type LoginChallenge,
  refreshCognitoTokens,
  respondToChallenge,
} from './cognito'

export type AuthUser = { id: string; name: string; email?: string | null }
export type AuthTenant = { id: string; name: string; platformId: string }

export type Profile = {
  user: AuthUser
  tenants: AuthTenant[]
  defaultTenantId?: string | null
}

type StoredSession = {
  accessToken: string
  refreshToken?: string
  accessTokenExpiresAt: number
}

type DemoLoginResponse = {
  AuthenticationResult?: { AccessToken?: string; RefreshToken?: string; ExpiresIn?: number }
}

const SESSION_KEY = 'yakusoku.auth.session'
const TENANT_KEY = 'yakusoku.auth.tenant'
/** Refresh a little before expiry so a request never leaves with a dying token. */
const REFRESH_SKEW_MS = 60_000

export function apiBaseUrl() {
  return (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/+$/, '')
}

export function isDevelopmentAuth() {
  return import.meta.env.VITE_AUTH_MODE === 'development'
}

function cognitoConfig() {
  const clientId = import.meta.env.VITE_COGNITO_CLIENT_ID?.trim()
  if (!clientId) {
    throw new CognitoRequestError('現在ログインできません。管理者にお問い合わせください。', 'MissingClientId')
  }
  const region = import.meta.env.VITE_COGNITO_REGION?.trim() || 'ap-northeast-1'
  return { clientId, endpoint: `https://cognito-idp.${region}.amazonaws.com/` }
}

/** The `exp` of a JWT in milliseconds, without verifying it (the API does that). */
export function jwtExpiry(token: string): number | undefined {
  const payload = token.split('.')[1]
  if (!payload) return undefined
  try {
    const json = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/')))
    return typeof json.exp === 'number' ? json.exp * 1000 : undefined
  } catch {
    return undefined
  }
}

function readSession(): StoredSession | undefined {
  try {
    const raw = localStorage.getItem(SESSION_KEY)
    if (!raw) return undefined
    const parsed = JSON.parse(raw) as Partial<StoredSession>
    if (typeof parsed.accessToken !== 'string' || typeof parsed.accessTokenExpiresAt !== 'number') {
      return undefined
    }
    return parsed as StoredSession
  } catch {
    return undefined
  }
}

function writeSession(session: StoredSession | undefined) {
  try {
    if (session) localStorage.setItem(SESSION_KEY, JSON.stringify(session))
    else localStorage.removeItem(SESSION_KEY)
  } catch {
    // Private mode: the session just lasts for this tab.
  }
}

/**
 * Holds the Cognito tokens for the signed-in operator.
 *
 * Same flow as courseboard's browser adapter: USER_PASSWORD_AUTH against a
 * public client, refresh with REFRESH_TOKEN_AUTH, and the API verifies the
 * access token against the Tachyon issuer before forwarding it to Field.
 */
class Session {
  private session = readSession()
  private refreshing: Promise<string | undefined> | null = null

  hasSession() {
    return isDevelopmentAuth() || Boolean(this.session)
  }

  async signIn(username: string, password: string) {
    const { clientId, endpoint } = cognitoConfig()
    return this.finishSignIn(await authenticateWithCognito(endpoint, clientId, username, password))
  }

  async confirmSignIn(challenge: LoginChallenge, answer: string) {
    const { clientId, endpoint } = cognitoConfig()
    return this.finishSignIn(await respondToChallenge(endpoint, clientId, challenge, answer))
  }

  private finishSignIn(result: CognitoPasswordResult): LoginChallenge | null {
    if (result.status === 'challenge') return result.challenge
    this.accept(result.tokens.accessToken, result.tokens.expiresIn, result.tokens.refreshToken)
    return null
  }

  /**
   * Signs in as the public demo account through the API, which holds its
   * password. False when the API has no demo account set up or is busy.
   */
  async signInToDemo(): Promise<boolean> {
    let response: Response
    try {
      response = await fetch(`${apiBaseUrl()}/v1/public/demo/login`, {
        method: 'POST',
        cache: 'no-store',
        headers: { Accept: 'application/json' },
      })
    } catch {
      return false
    }
    if (!response.ok) return false
    const body = await response.json().catch(() => undefined) as DemoLoginResponse | undefined
    const result = body?.AuthenticationResult
    if (!result?.AccessToken || !result.RefreshToken || typeof result.ExpiresIn !== 'number') return false
    this.accept(result.AccessToken, result.ExpiresIn, result.RefreshToken)
    return true
  }

  signOut() {
    this.session = undefined
    writeSession(undefined)
  }

  async getAccessToken(forceRefresh = false): Promise<string | undefined> {
    if (isDevelopmentAuth()) return import.meta.env.VITE_DEV_BEARER
    const current = this.session
    if (!current) return undefined
    if (!forceRefresh && Date.now() < current.accessTokenExpiresAt - REFRESH_SKEW_MS) {
      return current.accessToken
    }
    if (!current.refreshToken) return undefined
    this.refreshing ??= this.refresh(current.refreshToken).finally(() => {
      this.refreshing = null
    })
    return this.refreshing
  }

  private async refresh(refreshToken: string) {
    try {
      const { clientId, endpoint } = cognitoConfig()
      const tokens = await refreshCognitoTokens(endpoint, clientId, refreshToken)
      this.accept(tokens.accessToken, tokens.expiresIn, tokens.refreshToken)
      return tokens.accessToken
    } catch {
      return undefined
    }
  }

  private accept(accessToken: string, expiresIn: number, refreshToken?: string) {
    this.session = {
      accessToken,
      refreshToken: refreshToken ?? this.session?.refreshToken,
      accessTokenExpiresAt: jwtExpiry(accessToken) ?? Date.now() + expiresIn * 1000,
    }
    writeSession(this.session)
  }
}

export const session = new Session()

export function rememberedTenantId() {
  try {
    return localStorage.getItem(TENANT_KEY) ?? undefined
  } catch {
    return undefined
  }
}

export function rememberTenantId(tenantId: string | undefined) {
  try {
    if (tenantId) localStorage.setItem(TENANT_KEY, tenantId)
    else localStorage.removeItem(TENANT_KEY)
  } catch {
    // Ignore: the picker simply shows again next time.
  }
}

export class UnauthorizedError extends Error {
  constructor() {
    super('ログインの有効期限が切れました。もう一度ログインしてください。')
    this.name = 'UnauthorizedError'
  }
}

export async function loadProfile(): Promise<Profile> {
  const token = await session.getAccessToken()
  if (!token) throw new UnauthorizedError()
  let response = await fetchProfile(token)
  if (response.status === 401) {
    const refreshed = await session.getAccessToken(true)
    if (!refreshed) throw new UnauthorizedError()
    response = await fetchProfile(refreshed)
    if (response.status === 401) throw new UnauthorizedError()
  }
  if (!response.ok) throw new Error('ログイン情報を取得できませんでした。')
  return await response.json() as Profile
}

function fetchProfile(token: string) {
  return fetch(`${apiBaseUrl()}/v1/me`, {
    cache: 'no-store',
    headers: { Accept: 'application/json', Authorization: `Bearer ${token}` },
  })
}
