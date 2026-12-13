import { FormEvent, useCallback, useEffect, useState } from 'react'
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
import { currentRoute, migrateHashRoute, navigate, onRouteChange } from './navigate'

type AuthState =
  | { status: 'booting' }
  | { status: 'anonymous'; message?: string }
  | { status: 'error'; message: string }
  | { status: 'selecting'; profile: Profile }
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
      navigate('')
      void enter()
      return
    }
    session.signOut()
    setLiveDemo(false)
    rememberTenantId(undefined)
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
        <h1>開けませんでした</h1>
        <p className="error">{auth.message}</p>
        <div className="actions">
          <button onClick={() => void enter()}>再読み込み</button>
          <button className="secondary" onClick={signOut}>ログアウト</button>
        </div>
      </Centered>
    )
  }
  if (auth.status === 'selecting') {
    return (
      <TenantPicker
        profile={auth.profile}
        onPick={picked => {
          rememberTenantId(picked.id)
          setAuth({ status: 'ready', profile: auth.profile, tenant: picked })
        }}
        onSignOut={signOut}
      />
    )
  }

  return (
    <div className="shell">
      <header className="topbar">
        <a
          href="/"
          className="brand"
          onClick={event => {
            event.preventDefault()
            navigate('')
          }}
        >
          キャンセル料
        </a>
        <span className="tenant">{auth.tenant.name}</span>
        {isDemo() || isLiveDemo() ? <span className="status">デモ</span> : null}
        <span className="spacer" />
        {auth.profile.tenants.length > 1 ? (
          <button className="link" onClick={() => setAuth({ status: 'selecting', profile: auth.profile })}>
            テナント切替
          </button>
        ) : null}
        <span className="user">{auth.profile.user.name}</span>
        <button className="link" onClick={signOut}>{isDemo() || isLiveDemo() ? 'デモを終わる' : 'ログアウト'}</button>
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
      <main className="content" key={`${auth.tenant.id}:${demoEpoch}`}>
        {route === 'new' ? <NewFeePage tenant={auth.tenant} />
          : route === 'payment-page' ? <LogoPage tenantName={auth.tenant.name} />
          : route === 'results' ? <MonthlyResultsPage />
          : route === 'weekly-email' ? <WeeklyEmailPage />
          : route === 'templates' ? <TemplatesPage />
          : route === 'demo/outbox' && isDemo() ? <DemoOutboxPage />
          : route.startsWith('fees/') ? <FeeDetailPage key={route} id={decodeURIComponent(route.slice('fees/'.length))} tenant={auth.tenant} />
          : <FeeListPage />}
      </main>
    </div>
  )
}

function Centered({ children }: { children: React.ReactNode }) {
  return <main className="centered"><section className="card">{children}</section></main>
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
        <h1>開発モード</h1>
        <p>VITE_AUTH_MODE=development です。固定 bearer で API に接続します。</p>
        <button onClick={() => void onSignedIn()}>続ける</button>
      </Centered>
    )
  }

  return (
    <Centered>
      <h1>ログイン</h1>
      <p className="muted">TACHYON のアカウントでログインします。</p>
      {message ? <p className="notice">{message}</p> : null}
      <form onSubmit={submit} className="form">
        <label>
          メールアドレス
          <input type="email" autoComplete="username" value={username} onChange={e => setUsername(e.target.value)} required />
        </label>
        <label>
          パスワード
          <input type="password" autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} required />
        </label>
        {error ? <p className="error">{error}</p> : null}
        <button type="submit" disabled={busy}>{busy ? 'ログイン中…' : 'ログイン'}</button>
      </form>
      <div className="demo-entry">
        <p className="muted">アカウントがなくても、デモ用のゴルフ場で一連の流れを試せます。お金は動きません。</p>
        <button className="secondary wide" onClick={onDemo}>ログインせずにデモを見る</button>
      </div>
    </Centered>
  )
}

function TenantPicker({ profile, onPick, onSignOut }: {
  profile: Profile
  onPick: (tenant: AuthTenant) => void
  onSignOut: () => void
}) {
  return (
    <Centered>
      <h1>テナントを選択</h1>
      {profile.tenants.length === 0 ? (
        <p className="error">利用できるテナントがありません。TACHYON でテナントへの参加を確認してください。</p>
      ) : (
        <ul className="tenant-list">
          {profile.tenants.map(tenant => (
            <li key={tenant.id}>
              <button className="secondary wide" onClick={() => onPick(tenant)}>
                {tenant.name}
                {tenant.id === profile.defaultTenantId ? <span className="badge">既定</span> : null}
              </button>
            </li>
          ))}
        </ul>
      )}
      <button className="link" onClick={onSignOut}>ログアウト</button>
    </Centered>
  )
}
