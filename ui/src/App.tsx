import { FormEvent, useCallback, useEffect, useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Separator } from '@/components/ui/separator'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Centered, ErrorText, Field } from '@/components/page'
import { configureApi } from './api'
import {
  isDevelopmentAuth,
  loadProfile,
  rememberedTenantId,
  rememberTenantId,
  session,
  UnauthorizedError,
  type AuthTenant,
  type Profile,
} from './auth/session'
import { DemoBanner, DemoOutboxPage, DemoPaymentPage, LiveDemoBanner } from './demo/DemoPages'
import { DEMO_STATE_KEY } from './demo/field'
import { demoProfile, enterDemo, exitDemo, isDemo, isLiveDemo, resetDemo, setLiveDemo } from './demo/mode'
import { LogoPage } from './fees/LogoPage'
import { FeeDetailPage, FeeListPage, NewFeePage } from './fees/pages'
import { MonthlyResultsPage, WeeklyEmailPage } from './fees/ResultsPage'
import { TemplatesPage } from './fees/TemplatesPage'
import { currentRoute, migrateHashRoute, navigate, onRouteChange, routePath, setRouteTenant, urlTenantId } from './navigate'

type AuthState =
  | { status: 'booting' }
  | { status: 'anonymous'; message?: string }
  | { status: 'error'; message: string }
  | { status: 'selecting'; profile: Profile; message?: string }
  | { status: 'ready'; profile: Profile; tenant: AuthTenant }

let demoRequested = false

function useRoute() {
  const [route, setRoute] = useState(() => {
    migrateHashRoute()
    // `/demo` is the link to hand out: it opens the demo without a login.
    // The App starts it once mounted, since it may sign in first.
    if (currentRoute() === 'demo') {
      demoRequested = true
      window.history.replaceState(null, '', '/')
    }
    return currentRoute()
  })
  useEffect(() => onRouteChange(() => setRoute(currentRoute())), [])
  return route
}

export function App() {
  const [auth, setAuth] = useState<AuthState>({ status: 'booting' })
  const route = useRoute()

  const expire = useCallback(() => {
    session.signOut()
    configureApi(null, () => {})
    setAuth({ status: 'anonymous', message: 'ログインの有効期限が切れました。もう一度ログインしてください。' })
  }, [])

  const enter = useCallback(async () => {
    if (isDemo()) {
      const profile = demoProfile()
      setAuth({ status: 'ready', profile, tenant: profile.tenants[0]! })
      return
    }
    if (!session.hasSession()) {
      setAuth({ status: 'anonymous' })
      return
    }
    try {
      const profile = await loadProfile()
      // A link names its tenant: open on it, or say this account is not in it.
      const requested = urlTenantId()
      if (requested) {
        const named = profile.tenants.find(item => item.id === requested)
        if (named) {
          rememberTenantId(named.id)
          setAuth({ status: 'ready', profile, tenant: named })
        } else {
          setAuth({
            status: 'selecting',
            profile,
            message: `URL のテナント（${requested}）には、このアカウントでは入れません。入れるテナントから選んでください。`,
          })
        }
        return
      }
      const remembered = rememberedTenantId()
      const tenant = profile.tenants.find(item => item.id === remembered)
        ?? (profile.tenants.length === 1 ? profile.tenants[0] : undefined)
      if (tenant) setAuth({ status: 'ready', profile, tenant })
      else setAuth({ status: 'selecting', profile })
    } catch (error) {
      if (error instanceof UnauthorizedError) expire()
      else setAuth({ status: 'error', message: error instanceof Error ? error.message : String(error) })
    }
  }, [expire])

  const startDemo = useCallback(async () => {
    setAuth({ status: 'booting' })
    // The demo tenant when the API has its account; otherwise the sample in this browser.
    if (await session.signInToDemo()) {
      exitDemo()
      setLiveDemo(true)
      rememberTenantId(undefined)
    } else {
      setLiveDemo(false)
      enterDemo()
    }
    await enter()
  }, [enter])

  useEffect(() => {
    if (demoRequested) {
      demoRequested = false
      void startDemo()
    } else {
      void enter()
    }
  }, [enter, startDemo])

  const tenant = auth.status === 'ready' ? auth.tenant : null
  // Configure before children render so their first request carries the tenant.
  configureApi(tenant, expire)
  // The URL names the tenant on screen. Signed out, it keeps the tenant it had,
  // so signing in again returns to the same page.
  if (tenant) setRouteTenant(tenant.id)

  // The demo's data changes in another tab when its payment page is paid:
  // show the new state on the screens that only read.
  const [demoEpoch, setDemoEpoch] = useState(0)
  useEffect(() => {
    if (auth.status !== 'ready' || !isDemo()) return
    const readOnly = route === '' || route.startsWith('fees/') || route === 'results' || route === 'demo/outbox'
    if (!readOnly) return
    const listener = (event: StorageEvent) => {
      if (event.key === DEMO_STATE_KEY) setDemoEpoch(epoch => epoch + 1)
    }
    window.addEventListener('storage', listener)
    return () => window.removeEventListener('storage', listener)
  }, [auth.status, route])

  function signOut() {
    if (isDemo()) {
      // Leaving the demo goes back to the real login, if this browser has one.
      exitDemo()
      setRouteTenant(null)
      navigate('')
      void enter()
      return
    }
    session.signOut()
    setLiveDemo(false)
    rememberTenantId(undefined)
    setRouteTenant(null)
    navigate('')
    setAuth({ status: 'anonymous' })
  }

  // The payer's page: no header, no login, whatever the state of this browser.
  if (route.startsWith('demo/pay/')) {
    return <DemoPaymentPage id={decodeURIComponent(route.slice('demo/pay/'.length))} />
  }
  if (auth.status === 'booting') return <Centered><p>読み込み中…</p></Centered>
  if (auth.status === 'anonymous') return <LoginScreen message={auth.message} onSignedIn={enter} onDemo={() => void startDemo()} />
  if (auth.status === 'error') {
    return (
      <Centered>
        <h1 className="text-xl font-bold">開けませんでした</h1>
        <ErrorText>{auth.message}</ErrorText>
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => void enter()}>再読み込み</Button>
          <Button variant="outline" onClick={signOut}>ログアウト</Button>
        </div>
      </Centered>
    )
  }
  if (auth.status === 'selecting') {
    return (
      <TenantPicker
        profile={auth.profile}
        message={auth.message}
        onPick={picked => {
          rememberTenantId(picked.id)
          // Another tenant's page means nothing here: start on its list.
          const from = urlTenantId()
          setRouteTenant(picked.id)
          if (from && from !== picked.id) navigate('')
          setAuth({ status: 'ready', profile: auth.profile, tenant: picked })
        }}
        onSignOut={signOut}
      />
    )
  }

  return (
    <div className="min-h-screen">
      <header className="screen-only flex flex-wrap items-center gap-3 border-b bg-card px-4 py-2.5">
        <a
          href={routePath('')}
          className="font-bold text-foreground no-underline"
          onClick={event => {
            event.preventDefault()
            navigate('')
          }}
        >
          キャンセル料
        </a>
        <span className="text-muted-foreground">{auth.tenant.name}</span>
        {isDemo() || isLiveDemo() ? <Badge variant="outline">デモ</Badge> : null}
        <span className="flex-1" />
        {auth.profile.tenants.length > 1 ? (
          <Button variant="ghost" size="sm" onClick={() => setAuth({ status: 'selecting', profile: auth.profile })}>
            テナント切替
          </Button>
        ) : null}
        <span className="text-sm text-muted-foreground">{auth.profile.user.name}</span>
        <Button variant="ghost" size="sm" onClick={signOut}>{isDemo() || isLiveDemo() ? 'デモを終わる' : 'ログアウト'}</Button>
      </header>
      {isDemo() ? (
        <DemoBanner
          onReset={() => {
            resetDemo()
            navigate('')
            setDemoEpoch(epoch => epoch + 1)
          }}
          onExit={signOut}
        />
      ) : isLiveDemo() ? (
        <LiveDemoBanner onExit={signOut} />
      ) : null}
      <main className="mx-auto max-w-[960px] px-4 py-6 print:max-w-none print:p-0" key={`${auth.tenant.id}:${demoEpoch}`}>
        {route === 'new' ? <NewFeePage tenant={auth.tenant} />
          : route === 'payment-page' ? <LogoPage tenantName={auth.tenant.name} />
          : route === 'results' ? <MonthlyResultsPage />
          : route === 'weekly-email' ? <WeeklyEmailPage email={auth.profile.user.email ?? ''} />
          : route === 'templates' ? <TemplatesPage />
          : route === 'demo/outbox' && isDemo() ? <DemoOutboxPage />
          : route.startsWith('fees/') ? <FeeDetailPage key={route} id={decodeURIComponent(route.slice('fees/'.length))} tenant={auth.tenant} />
          : <FeeListPage />}
      </main>
    </div>
  )
}

function LoginScreen({ message, onSignedIn, onDemo }: {
  message?: string
  onSignedIn: () => Promise<void>
  onDemo: () => void
}) {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await session.signIn(username.trim(), password)
      await onSignedIn()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setBusy(false)
    }
  }

  if (isDevelopmentAuth()) {
    return (
      <Centered>
        <h1 className="text-xl font-bold">開発モード</h1>
        <p className="text-sm">VITE_AUTH_MODE=development です。固定 bearer で API に接続します。</p>
        <Button onClick={() => void onSignedIn()}>続ける</Button>
      </Centered>
    )
  }

  return (
    <Centered>
      <div className="space-y-1">
        <h1 className="text-xl font-bold">ログイン</h1>
        <p className="text-sm text-muted-foreground">TACHYON のアカウントでログインします。</p>
      </div>
      {message ? <Alert variant="success"><AlertDescription>{message}</AlertDescription></Alert> : null}
      <form onSubmit={submit} className="grid gap-4">
        <Field label="メールアドレス" htmlFor="login-email">
          <Input id="login-email" type="email" autoComplete="username" value={username} onChange={e => setUsername(e.target.value)} required />
        </Field>
        <Field label="パスワード" htmlFor="login-password">
          <Input id="login-password" type="password" autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} required />
        </Field>
        {error ? <ErrorText>{error}</ErrorText> : null}
        <Button type="submit" disabled={busy}>{busy ? 'ログイン中…' : 'ログイン'}</Button>
      </form>
      <Separator />
      <div className="grid gap-2">
        <p className="text-sm text-muted-foreground">アカウントがなくても、デモ用のゴルフ場で一連の流れを試せます。お金は動きません。</p>
        <Button variant="outline" className="w-full" onClick={onDemo}>ログインせずにデモを見る</Button>
      </div>
    </Centered>
  )
}

function TenantPicker({ profile, message, onPick, onSignOut }: {
  profile: Profile
  message?: string
  onPick: (tenant: AuthTenant) => void
  onSignOut: () => void
}) {
  return (
    <Centered>
      <h1 className="text-xl font-bold">テナントを選択</h1>
      {message ? <Alert><AlertDescription>{message}</AlertDescription></Alert> : null}
      {profile.tenants.length === 0 ? (
        <ErrorText>利用できるテナントがありません。TACHYON でテナントへの参加を確認してください。</ErrorText>
      ) : (
        <ul className="grid gap-2">
          {profile.tenants.map(tenant => (
            <li key={tenant.id}>
              <Button variant="outline" className="w-full justify-between" onClick={() => onPick(tenant)}>
                {tenant.name}
                {tenant.id === profile.defaultTenantId ? <Badge variant="secondary">既定</Badge> : null}
              </Button>
            </li>
          ))}
        </ul>
      )}
      <Button variant="link" className="justify-self-start px-0" onClick={onSignOut}>ログアウト</Button>
    </Centered>
  )
}
