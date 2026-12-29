import { useRef, useState } from 'react'
import { Centered, Field } from '@/components/page'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Separator } from '@/components/ui/separator'
import { type CodeMethod, CognitoRequestError, type LoginChallenge, loginErrorMessage } from './cognito'
import { isDevelopmentAuth, session } from './session'

const METHOD_LABELS: Record<CodeMethod, string> = {
  SOFTWARE_TOKEN_MFA: '認証アプリ',
  SMS_MFA: 'SMS',
  SMS_OTP: 'SMS',
  EMAIL_MFA: 'メール',
  EMAIL_OTP: 'メール',
}

function instructions(challenge: LoginChallenge | null) {
  if (!challenge) return 'TACHYON に登録したメールアドレスとパスワードを入力してください。'
  if (challenge.name === 'SELECT_MFA_TYPE') return '本人確認に使う方法を選んでください。'
  if (challenge.name === 'SOFTWARE_TOKEN_MFA') return '認証アプリに表示されている TACHYON の6桁のコードを入力してください。'
  return METHOD_LABELS[challenge.name] + 'で届いた確認コードを入力してください。'
}

export function LoginScreen({ message, onSignedIn, onDemo }: {
  message?: string
  onSignedIn: () => Promise<void>
  onDemo: () => void
}) {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [challenge, setChallenge] = useState<LoginChallenge | null>(null)
  const [code, setCode] = useState('')
  const codeInput = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(message ?? null)

  async function submit(answer: string) {
    if (busy) return
    if (challenge && challenge.name !== 'SELECT_MFA_TYPE') {
      const app = challenge.name === 'SOFTWARE_TOKEN_MFA'
      if (app ? !/^[0-9]{6}$/.test(answer) : !/^[0-9]+$/.test(answer)) {
        setError(app ? '確認コードは6桁の数字で入力してください。' : '届いた確認コードを数字で入力してください。')
        codeInput.current?.focus()
        return
      }
    }
    setBusy(true)
    setError(null)
    try {
      const next = challenge
        ? await session.confirmSignIn(challenge, answer)
        : await session.signIn(username.trim(), password)
      setPassword('')
      setCode('')
      setChallenge(next)
      if (!next) await onSignedIn()
    } catch (err) {
      if (err instanceof CognitoRequestError && err.restart) {
        setChallenge(null)
        setPassword('')
      }
      setCode('')
      setError(loginErrorMessage(err))
      codeInput.current?.focus()
    } finally {
      setBusy(false)
    }
  }

  if (isDevelopmentAuth()) {
    return (
      <Centered>
        <h1 className="text-xl font-bold">開発モード</h1>
        <Button onClick={() => void onSignedIn()}>続ける</Button>
      </Centered>
    )
  }

  return (
    <Centered>
      <div className="space-y-1">
        <h1 className="text-xl font-bold">
          {!challenge ? 'ログイン' : challenge.name === 'SELECT_MFA_TYPE' ? '確認方法を選択' : '確認コードを入力'}
        </h1>
        <p className="text-sm text-muted-foreground" id="login-instructions">{instructions(challenge)}</p>
      </div>
      <form
        className="grid gap-4"
        onChange={() => setError(null)}
        onSubmit={event => {
          event.preventDefault()
          void submit(code)
        }}
      >
        {!challenge ? (
          <>
            <Field label="メールアドレス" htmlFor="login-email">
              <Input id="login-email" type="email" autoComplete="username" value={username} onChange={e => setUsername(e.target.value)} required readOnly={busy} />
            </Field>
            <Field label="パスワード" htmlFor="login-password">
              <Input id="login-password" type="password" autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} required readOnly={busy} />
            </Field>
          </>
        ) : challenge.name === 'SELECT_MFA_TYPE' ? (
          challenge.methods.map(method => (
            <Button key={method} type="button" variant="outline" disabled={busy} onClick={() => void submit(method)}>
              {METHOD_LABELS[method]}
            </Button>
          ))
        ) : (
          <Field label="確認コード" htmlFor="login-code">
            <Input
              ref={codeInput}
              id="login-code"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              autoFocus
              readOnly={busy}
              aria-describedby={error ? 'login-instructions login-error' : 'login-instructions'}
              aria-invalid={Boolean(error)}
              className="h-11 text-center font-medium tracking-[0.25em] tabular-nums md:text-lg"
              value={code}
              onChange={event => setCode(event.target.value.normalize('NFKC').replace(/[\s-]/g, ''))}
            />
          </Field>
        )}
        {error ? <Alert variant="destructive" id="login-error"><AlertDescription>{error}</AlertDescription></Alert> : null}
        {challenge?.name !== 'SELECT_MFA_TYPE' ? (
          <Button type="submit" disabled={busy}>
            {busy ? '確認中…' : challenge ? '確認してログイン' : 'ログイン'}
          </Button>
        ) : null}
        {challenge ? (
          <Button type="button" variant="link" disabled={busy} onClick={() => {
            setChallenge(null)
            setCode('')
            setError(null)
          }}>ログイン画面に戻る</Button>
        ) : null}
      </form>
      {!challenge ? (
        <>
          <Separator />
          <div className="grid gap-2">
            <p className="text-sm text-muted-foreground">アカウントがなくても、デモ用のゴルフ場で一連の流れを試せます。お金は動きません。</p>
            <Button variant="outline" className="w-full" onClick={onDemo} disabled={busy}>ログインせずにデモを見る</Button>
          </div>
        </>
      ) : null}
    </Centered>
  )
}
