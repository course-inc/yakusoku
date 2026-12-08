const ROUTE_CHANGE = 'yakusoku:route'

/** Moves to `/{route}` without a reload. The host serves index.html for every path. */
export function navigate(route: string) {
  const path = `/${route.replace(/^\/+/, '')}`
  if (path === window.location.pathname) return
  window.history.pushState(null, '', path)
  window.dispatchEvent(new Event(ROUTE_CHANGE))
}

/** The current route without the leading slash, e.g. `new` or `fees/inv_01`. */
export function currentRoute() {
  return window.location.pathname.replace(/^\/+/, '').replace(/\/+$/, '')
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
