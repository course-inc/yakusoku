import { browserStore, DEMO_TENANT, DEMO_USER, handleDemoRequest, payDemoFee, seedState, type DemoState } from './field'

/**
 * Whether this browser is in the demo. Kept apart from the login session so
 * leaving the demo never touches a real sign-in.
 */
const DEMO_MODE_KEY = 'yakusoku.demo.active'

/** Signed in as the public demo account: real Field, the demo tenant only. */
const LIVE_DEMO_KEY = 'yakusoku.demo.live'

export function isLiveDemo() {
  try {
    return localStorage.getItem(LIVE_DEMO_KEY) === '1'
  } catch {
    return false
  }
}

export function setLiveDemo(live: boolean) {
  try {
    if (live) localStorage.setItem(LIVE_DEMO_KEY, '1')
    else localStorage.removeItem(LIVE_DEMO_KEY)
  } catch {
    // Private mode: only the banner is lost.
  }
}

export function isDemo() {
  try {
    return localStorage.getItem(DEMO_MODE_KEY) === '1'
  } catch {
    return false
  }
}

export function enterDemo() {
  try {
    localStorage.setItem(DEMO_MODE_KEY, '1')
  } catch {
    // Private mode: the demo still runs, it just is not remembered.
  }
  if (!browserStore.load()) browserStore.save(seedState())
}

export function exitDemo() {
  try {
    localStorage.removeItem(DEMO_MODE_KEY)
  } catch {
    // Nothing stored.
  }
}

/** Back to the sample data, as at the start of a demo. */
export function resetDemo() {
  browserStore.save(seedState())
}

/** A function, not a constant: `api.ts` and the demo import each other through the templates. */
export function demoProfile() {
  return { user: { ...DEMO_USER }, tenants: [{ ...DEMO_TENANT }], defaultTenantId: DEMO_TENANT.id }
}

export function demoRequest(path: string, init: RequestInit = {}) {
  return handleDemoRequest(browserStore, path, init)
}

export function demoState(): DemoState {
  const state = browserStore.load()
  if (state) return state
  const seeded = seedState()
  browserStore.save(seeded)
  return seeded
}

export function payInDemo(id: string) {
  const state = demoState()
  const fee = payDemoFee(state, id)
  browserStore.save(state)
  return fee
}
