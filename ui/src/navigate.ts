const ROUTE_CHANGE = 'yakusoku:route'

/**
 * Screens live under `/t/{tenantId}/…`, so a link names the tenant it shows
 * and opens on that tenant in any browser. The payer's demo page and the
 * `/demo` entry stay outside: they belong to no signed-in tenant.
 */
let routeTenantId: string | null = null

type ParsedPath = { tenantId: string | null; route: string }

export function parsePath(pathname: string): ParsedPath {
  const path = pathname.replace(/^\/+/, '').replace(/\/+$/, '')
  const scoped = path.match(/^t\/([^/]+)(?:\/(.*))?$/)
  if (!scoped) return { tenantId: null, route: path }
  return { tenantId: decodeURIComponent(scoped[1]!), route: scoped[2] ?? '' }
}

function isPublicRoute(route: string) {
  return route === 'demo' || route.startsWith('demo/pay/')
}

/** The path for `route` under the tenant the screens show, e.g. `/t/tn_01/fees/inv_01`. */
export function routePath(route: string, tenantId: string | null = routeTenantId) {
  const clean = route.replace(/^\/+/, '')
  if (!tenantId || isPublicRoute(clean)) return `/${clean}`
  return `/t/${encodeURIComponent(tenantId)}${clean ? `/${clean}` : ''}`
}

/** Moves to `route` without a reload. The host serves index.html for every path. */
export function navigate(route: string) {
  const path = routePath(route)
  if (path === window.location.pathname) return
  window.history.pushState(null, '', path)
  window.dispatchEvent(new Event(ROUTE_CHANGE))
}

/** The current route without the tenant or the leading slash, e.g. `new` or `fees/inv_01`. */
export function currentRoute() {
  return parsePath(window.location.pathname).route
}

/** The tenant the URL names, if it names one. */
export function urlTenantId() {
  return parsePath(window.location.pathname).tenantId
}

/**
 * Sets the tenant the screens show and puts it in the URL, keeping the page.
 * `null` takes it out (signed out). Safe to call on every render.
 */
export function setRouteTenant(tenantId: string | null) {
  routeTenantId = tenantId
  const path = routePath(currentRoute(), tenantId)
  if (path === window.location.pathname) return
  window.history.replaceState(null, '', `${path}${window.location.search}`)
}

/**
 * Links shared before routes moved off the hash (`/#/new`) still open the
 * right page: the hash is turned into the path once, at startup.
 */
export function migrateHashRoute() {
  const legacy = window.location.hash.match(/^#\/(.*)$/)
  if (!legacy) return
  window.history.replaceState(null, '', `/${legacy[1]}`)
}

export function onRouteChange(listener: () => void) {
  window.addEventListener('popstate', listener)
  window.addEventListener(ROUTE_CHANGE, listener)
  return () => {
    window.removeEventListener('popstate', listener)
    window.removeEventListener(ROUTE_CHANGE, listener)
  }
}
