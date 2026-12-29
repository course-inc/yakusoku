const CODE_METHODS = ['SOFTWARE_TOKEN_MFA', 'SMS_MFA', 'SMS_OTP', 'EMAIL_OTP', 'EMAIL_MFA'] as const
export type CodeMethod = typeof CODE_METHODS[number]

/** Only keep this in the active login screen. It is not a signed-in session. */
export type LoginChallenge = { username: string; session: string } & (
  | { name: CodeMethod }
  | { name: 'SELECT_MFA_TYPE'; methods: CodeMethod[] }
)

type CognitoAuthenticationResult = {
  AccessToken?: string
  IdToken?: string
  RefreshToken?: string
  ExpiresIn?: number
}

type CognitoResponse = {
  AuthenticationResult?: CognitoAuthenticationResult
  ChallengeName?: string
  ChallengeParameters?: Record<string, string>
  Session?: string
  __type?: string
}

export type CognitoTokens = {
  accessToken: string
  idToken: string
  refreshToken?: string
  expiresIn: number
}

export type CognitoPasswordResult =
  | { status: 'authenticated'; tokens: CognitoTokens }
  | { status: 'challenge'; challenge: LoginChallenge }

const RETRY_LOGIN = 'ログインできませんでした。しばらく待ってから、もう一度お試しください。'
const START_OVER = '本人確認の有効期限が切れました。もう一度ログインしてください。'

export class CognitoRequestError extends Error {
  constructor(
    message: string,
    readonly code = 'unknown',
    readonly restart = false,
  ) {
    super(message)
    this.name = 'CognitoRequestError'
  }
}

/** Only messages written for the login screen may reach the user. */
export function loginErrorMessage(error: unknown) {
  return error instanceof CognitoRequestError ? error.message : RETRY_LOGIN
}

export async function authenticateWithCognito(
  endpoint: string,
  clientId: string,
  username: string,
  password: string,
): Promise<CognitoPasswordResult> {
  const response = await cognitoRequest(endpoint, 'InitiateAuth', {
    AuthFlow: 'USER_PASSWORD_AUTH',
    ClientId: clientId,
    AuthParameters: {
      USERNAME: username,
      PASSWORD: password,
    },
  })
  return readSignIn(response, username)
}

export async function respondToChallenge(
  endpoint: string,
  clientId: string,
  challenge: LoginChallenge,
  answer: string,
): Promise<CognitoPasswordResult> {
  const selecting = challenge.name === 'SELECT_MFA_TYPE'
  if (selecting && (!isCodeMethod(answer) || !challenge.methods.includes(answer))) {
    throw new CognitoRequestError('一覧から確認方法を選んでください。', 'InvalidMethod')
  }
  const response = await cognitoRequest(endpoint, 'RespondToAuthChallenge', {
    ClientId: clientId,
    Session: challenge.session,
    ChallengeName: challenge.name,
    ChallengeResponses: {
      USERNAME: challenge.username,
      [selecting ? 'ANSWER' : challenge.name + '_CODE']: answer,
    },
  })
  return readSignIn(response, challenge.username)
}

function isCodeMethod(value: unknown): value is CodeMethod {
  return CODE_METHODS.some(method => method === value)
}

function offeredMethods(raw?: string): CodeMethod[] {
  try {
    const methods: unknown = JSON.parse(raw ?? '[]')
    return Array.isArray(methods) ? methods.filter(isCodeMethod) : []
  } catch {
    return []
  }
}

function readSignIn(response: CognitoResponse, username: string): CognitoPasswordResult {
  const { ChallengeName: name, ChallengeParameters: params, Session: session } = response
  if (!name) {
    return { status: 'authenticated', tokens: normalizeTokens(response.AuthenticationResult, true) }
  }
  if (name === 'NEW_PASSWORD_REQUIRED') {
    throw new CognitoRequestError('TACHYON で新しいパスワードを設定してから、もう一度ログインしてください。', name, true)
  }
  if (name === 'MFA_SETUP') {
    throw new CognitoRequestError('TACHYON で2段階認証を設定してから、もう一度ログインしてください。', name, true)
  }
  if (typeof session === 'string' && session) {
    // When the login is an email alias, use the account name returned by Cognito.
    const account = params?.USER_ID_FOR_SRP || params?.USERNAME || username
    if (isCodeMethod(name)) {
      return { status: 'challenge', challenge: { name, session, username: account } }
    }
    if (name === 'SELECT_MFA_TYPE') {
      const methods = offeredMethods(params?.MFAS_CAN_CHOOSE)
      if (methods.length) return { status: 'challenge', challenge: { name, session, username: account, methods } }
    }
  }
  throw new CognitoRequestError('ログインを完了できませんでした。管理者にログイン方法をご確認ください。', name, true)
}

export async function refreshCognitoTokens(
  endpoint: string,
  clientId: string,
  refreshToken: string,
): Promise<CognitoTokens> {
  const response = await cognitoRequest(endpoint, 'InitiateAuth', {
    AuthFlow: 'REFRESH_TOKEN_AUTH',
    ClientId: clientId,
    AuthParameters: { REFRESH_TOKEN: refreshToken },
  })
  return {
    ...normalizeTokens(response.AuthenticationResult, false),
    refreshToken: response.AuthenticationResult?.RefreshToken ?? refreshToken,
  }
}

async function cognitoRequest(
  endpoint: string,
  operation: 'InitiateAuth' | 'RespondToAuthChallenge',
  body: Record<string, unknown>,
): Promise<CognitoResponse> {
  let response: Response
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      credentials: 'omit',
      cache: 'no-store',
      headers: {
        'Content-Type': 'application/x-amz-json-1.1',
        'X-Amz-Target': 'AWSCognitoIdentityProviderService.' + operation,
      },
      body: JSON.stringify(body),
    })
  } catch {
    throw new CognitoRequestError('通信できませんでした。インターネット接続を確認して、もう一度お試しください。', 'NetworkError')
  }

  const payload: CognitoResponse | null = await response.json().catch(() => null)
  if (!response.ok) {
    const type = typeof payload?.__type === 'string' ? payload.__type : response.headers.get('x-amzn-errortype')
    const code = type?.split('#').pop()?.split(':')[0] || `HTTP_${response.status}`
    throw requestError(code, operation === 'RespondToAuthChallenge')
  }
  if (!payload) throw new CognitoRequestError(RETRY_LOGIN, 'InvalidResponse', true)
  return payload
}

function requestError(code: string, verifying: boolean) {
  if (verifying && (code === 'NotAuthorizedException' || code === 'ExpiredCodeException')) {
    return new CognitoRequestError(START_OVER, code, true)
  }
  if (code === 'CodeMismatchException') {
    return new CognitoRequestError('確認コードが違います。最新のコードを確認して、もう一度入力してください。', code)
  }
  if (code === 'NotAuthorizedException' || code === 'UserNotFoundException') {
    return new CognitoRequestError('メールアドレスまたはパスワードが違います。入力内容をご確認ください。', code)
  }
  if (code === 'UserNotConfirmedException') {
    return new CognitoRequestError('アカウントの確認が済んでいません。登録時の確認メールをご確認ください。', code)
  }
  if (code === 'PasswordResetRequiredException') {
    return new CognitoRequestError('TACHYON でパスワードを再設定してから、もう一度ログインしてください。', code, true)
  }
  if (code === 'TooManyRequestsException' || code === 'LimitExceededException' || code === 'HTTP_429') {
    return new CognitoRequestError('試行回数が多すぎます。しばらく待ってから、もう一度お試しください。', code)
  }
  return new CognitoRequestError(RETRY_LOGIN, code)
}

function normalizeTokens(
  result: CognitoAuthenticationResult | undefined,
  requireRefreshToken: boolean,
): CognitoTokens {
  if (typeof result?.AccessToken !== 'string' || !result.AccessToken ||
      typeof result.IdToken !== 'string' || !result.IdToken ||
      (requireRefreshToken && (typeof result.RefreshToken !== 'string' || !result.RefreshToken))) {
    throw new CognitoRequestError(RETRY_LOGIN, 'IncompleteAuthentication', true)
  }
  return {
    accessToken: result.AccessToken,
    idToken: result.IdToken,
    refreshToken: result.RefreshToken,
    expiresIn: result.ExpiresIn ?? 3600,
  }
}
