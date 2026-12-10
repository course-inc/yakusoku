import { apiBaseUrl, session, UnauthorizedError, type AuthTenant } from './auth/session'
import { DemoApiError } from './demo/field'
import { demoRequest, isDemo } from './demo/mode'

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message)
    this.name = 'ApiError'
  }
}

let currentTenant: AuthTenant | null = null
let onUnauthorized: () => void = () => {}

export function configureApi(tenant: AuthTenant | null, unauthorized: () => void) {
  currentTenant = tenant
  onUnauthorized = unauthorized
}

async function send(path: string, init: RequestInit, token: string) {
  if (!currentTenant) throw new ApiError('テナントが選ばれていません。', 400)
  const headers = new Headers(init.headers)
  headers.set('Accept', 'application/json')
  if (init.body) headers.set('Content-Type', 'application/json')
  headers.set('Authorization', `Bearer ${token}`)
  headers.set('x-operator-id', currentTenant.id)
  headers.set('x-platform-id', currentTenant.platformId)
  return fetch(`${apiBaseUrl()}/field-api${path}`, { ...init, headers, cache: 'no-store' })
}

/** Calls Field's cancellation-fee API through the yakusoku API, refreshing the login once on 401. */
export async function fieldApiJson<T>(path: string, init: RequestInit = {}): Promise<T> {
  if (isDemo()) return demoApiJson<T>(path, init)
  const token = await session.getAccessToken()
  if (!token) {
    onUnauthorized()
    throw new UnauthorizedError()
  }
  let response = await send(path, init, token)
  if (response.status === 401) {
    const refreshed = await session.getAccessToken(true)
    if (refreshed) response = await send(path, init, refreshed)
    if (response.status === 401) {
      onUnauthorized()
      throw new UnauthorizedError()
    }
  }
  const raw = await response.text()
  if (!response.ok) throw new ApiError(errorMessage(raw, response.status), response.status)
  return (raw ? JSON.parse(raw) : undefined) as T
}

export function errorMessage(raw: string, status: number) {
  if (status === 403) return 'この操作の権限がありません。Field の権限設定を確認してください。'
  try {
    const body = JSON.parse(raw) as { message?: string; error?: string | { message?: string } }
    const nested = typeof body.error === 'object' ? body.error?.message : body.error
    return body.message ?? nested ?? `エラーが発生しました (${status})`
  } catch {
    return raw || `エラーが発生しました (${status})`
  }
}

/** The demo answers in the browser: nothing reaches Field, no SMS or email goes out. */
async function demoApiJson<T>(path: string, init: RequestInit): Promise<T> {
  // A short pause so the screens show their loading states as they would against Field.
  await new Promise(resolve => setTimeout(resolve, 150))
  try {
    return demoRequest(path, init) as T
  } catch (error) {
    if (error instanceof DemoApiError) throw new ApiError(error.message, error.status)
    throw error
  }
}
