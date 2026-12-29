import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { loginErrorMessage } from './cognito'
import { session } from './session'

const login = 'operator@example.com'
const clientId = 'test-client'
const mfa = {
  ChallengeName: 'SOFTWARE_TOKEN_MFA',
  ChallengeParameters: { USER_ID_FOR_SRP: 'operator-id' },
  Session: 'pending-verification',
}
const authenticated = {
  AuthenticationResult: { AccessToken: 'access', IdToken: 'id', RefreshToken: 'refresh', ExpiresIn: 3600 },
}
const request = vi.fn<typeof fetch>()
const setItem = vi.fn()

function body(index: number) {
  return JSON.parse(String(request.mock.calls[index]![1]!.body))
}

function rejectWith(code: string) {
  request.mockResolvedValueOnce(Response.json({ __type: 'provider#' + code, message: 'internal details' }, { status: 400 }))
}

beforeEach(() => {
  vi.stubEnv('VITE_AUTH_MODE', '')
  vi.stubEnv('VITE_COGNITO_CLIENT_ID', clientId)
  vi.stubGlobal('fetch', request)
  vi.stubGlobal('localStorage', { setItem, removeItem: vi.fn() })
  session.signOut()
})

afterEach(() => {
  session.signOut()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.resetAllMocks()
})

describe('operator login', () => {
  it('still signs in without an additional step and keeps the refresh token across renewals', async () => {
    request.mockResolvedValueOnce(Response.json(authenticated))
    expect(await session.signIn(login, 'test-password')).toBeNull()
    expect(body(0)).toEqual({
      AuthFlow: 'USER_PASSWORD_AUTH',
      AuthParameters: { USERNAME: login, PASSWORD: 'test-password' },
      ClientId: clientId,
    })
    expect(await session.getAccessToken()).toBe('access')
    for (const index of [1, 2]) {
      request.mockResolvedValueOnce(Response.json({ AuthenticationResult: { AccessToken: 'renewed', IdToken: 'id' } }))
      expect(await session.getAccessToken(true)).toBe('renewed')
      expect(body(index)).toEqual({
        AuthFlow: 'REFRESH_TOKEN_AUTH',
        AuthParameters: { REFRESH_TOKEN: 'refresh' },
        ClientId: clientId,
      })
    }
  })

  it('waits for the authenticator code before saving a session', async () => {
    request.mockResolvedValueOnce(Response.json(mfa))
    const challenge = await session.signIn(login, 'test-password')
    expect(challenge).toEqual({ name: 'SOFTWARE_TOKEN_MFA', username: 'operator-id', session: mfa.Session })
    expect(session.hasSession()).toBe(false)
    expect(setItem).not.toHaveBeenCalled()

    request.mockResolvedValueOnce(Response.json(authenticated))
    expect(await session.confirmSignIn(challenge!, '012345')).toBeNull()
    const options = request.mock.calls[1]![1]!
    expect(options.headers).toMatchObject({ 'X-Amz-Target': 'AWSCognitoIdentityProviderService.RespondToAuthChallenge' })
    expect(body(1)).toEqual({
      ClientId: clientId,
      Session: mfa.Session,
      ChallengeName: mfa.ChallengeName,
      ChallengeResponses: { USERNAME: 'operator-id', SOFTWARE_TOKEN_MFA_CODE: '012345' },
    })
    expect(await session.getAccessToken()).toBe('access')
    expect(setItem).toHaveBeenCalledTimes(1)
    expect(JSON.parse(setItem.mock.calls[0]![1])).toEqual({
      accessToken: 'access', refreshToken: 'refresh', accessTokenExpiresAt: expect.any(Number),
    })
  })

  it.each(['SMS_MFA', 'SMS_OTP', 'EMAIL_MFA', 'EMAIL_OTP'])('sends a %s answer with the original login when no alias is returned', async name => {
    request.mockResolvedValueOnce(Response.json({ ChallengeName: name, Session: 'pending' }))
    const challenge = await session.signIn(login, 'test-password')
    request.mockResolvedValueOnce(Response.json(authenticated))
    expect(await session.confirmSignIn(challenge!, '012345')).toBeNull()
    expect(body(1).ChallengeResponses).toEqual({ USERNAME: login, [name + '_CODE']: '012345' })
  })

  it('only offers supported methods and continues with the new session after selecting one', async () => {
    request.mockResolvedValueOnce(Response.json({
      ChallengeName: 'SELECT_MFA_TYPE', Session: 'choose',
      ChallengeParameters: { USERNAME: 'account', MFAS_CAN_CHOOSE: '["SMS_MFA","SOFTWARE_TOKEN_MFA","UNKNOWN"]' },
    }))
    const choice = await session.signIn(login, 'test-password')
    expect(choice).toMatchObject({ methods: ['SMS_MFA', 'SOFTWARE_TOKEN_MFA'] })
    await expect(session.confirmSignIn(choice!, 'EMAIL_OTP')).rejects.toMatchObject({ code: 'InvalidMethod' })
    expect(request).toHaveBeenCalledTimes(1)
    request.mockResolvedValueOnce(Response.json({ ChallengeName: 'SMS_MFA', Session: 'next' }))
    const challenge = await session.confirmSignIn(choice!, 'SMS_MFA')
    expect(body(1)).toMatchObject({
      ChallengeName: 'SELECT_MFA_TYPE', Session: 'choose', ChallengeResponses: { USERNAME: 'account', ANSWER: 'SMS_MFA' },
    })
    expect(setItem).not.toHaveBeenCalled()
    request.mockResolvedValueOnce(Response.json(authenticated))
    await session.confirmSignIn(challenge!, '123456')
    expect(body(2)).toMatchObject({
      ChallengeName: 'SMS_MFA', Session: 'next', ChallengeResponses: { USERNAME: 'account', SMS_MFA_CODE: '123456' },
    })
  })

  it('allows a new code after a mismatch without repeating password authentication', async () => {
    request.mockResolvedValueOnce(Response.json(mfa))
    const challenge = await session.signIn(login, 'test-password')
    rejectWith('CodeMismatchException')
    await expect(session.confirmSignIn(challenge!, '111111')).rejects.toMatchObject({
      message: expect.stringContaining('最新のコード'), restart: false,
    })
    expect(setItem).not.toHaveBeenCalled()
    request.mockResolvedValueOnce(Response.json(authenticated))
    expect(await session.confirmSignIn(challenge!, '222222')).toBeNull()
    expect(body(2).Session).toBe(mfa.Session)
  })

  it.each(['ExpiredCodeException', 'NotAuthorizedException'])('restarts an expired verification on %s', async code => {
    request.mockResolvedValueOnce(Response.json(mfa))
    const challenge = await session.signIn(login, 'test-password')
    rejectWith(code)
    await expect(session.confirmSignIn(challenge!, '123456')).rejects.toMatchObject({
      message: expect.stringContaining('もう一度ログイン'), restart: true,
    })
    expect(session.hasSession()).toBe(false)
  })

  it.each([
    [{ ChallengeName: 'NEW_PASSWORD_REQUIRED' }, 'パスワード'],
    [{ ChallengeName: 'MFA_SETUP' }, '2段階認証'],
    [{ ChallengeName: 'CUSTOM_CHALLENGE', ...authenticated }, '管理者'],
    [{ ChallengeName: 'SOFTWARE_TOKEN_MFA' }, '管理者'],
    [{ ChallengeName: 'SELECT_MFA_TYPE', Session: 'pending', ChallengeParameters: { MFAS_CAN_CHOOSE: 'invalid' } }, '管理者'],
    [{}, 'もう一度'],
    [{ AuthenticationResult: { AccessToken: 'access', IdToken: 'id' } }, 'もう一度'],
    [{ AuthenticationResult: { AccessToken: 'access', RefreshToken: 'refresh' } }, 'もう一度'],
  ] as const)('does not sign in or show technical details for an incomplete result %#', async (response, hint) => {
    request.mockResolvedValueOnce(Response.json(response))
    await expect(session.signIn(login, 'test-password')).rejects.toMatchObject({
      message: expect.stringContaining(hint), restart: true,
    })
    expect(setItem).not.toHaveBeenCalled()
  })

  it.each([
    ['NotAuthorizedException', 'メールアドレス'],
    ['UserNotFoundException', 'メールアドレス'],
    ['UserNotConfirmedException', '確認メール'],
    ['PasswordResetRequiredException', '再設定'],
    ['TooManyRequestsException', 'しばらく'],
    ['InvalidParameterException', 'もう一度'],
    ['UnexpectedException', 'もう一度'],
  ])('keeps %s out of the user-facing message', async (code, hint) => {
    rejectWith(code)
    const error = await session.signIn(login, 'test-password').catch(reason => reason)
    expect(error).toMatchObject({ code })
    expect(loginErrorMessage(error)).toContain(hint)
    expect(loginErrorMessage(error)).not.toMatch(/Cognito|token|Exception|internal details|HTTP/i)
  })

  it('gives a safe next step for network, configuration and unexpected errors', async () => {
    request.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    await expect(session.signIn(login, 'test-password')).rejects.toThrow('インターネット接続')
    vi.stubEnv('VITE_COGNITO_CLIENT_ID', '')
    await expect(session.signIn(login, 'test-password')).rejects.toThrow('管理者')
    expect(loginErrorMessage(new Error('raw provider error'))).toMatch(/もう一度お試しください/)
  })
})
