import { useEffect, useState } from 'react'

/** Pages of the app, addressed as #/home, #/annotate, #/flame, #/help and #/about (no router library). */
export type Route = 'home' | 'annotate' | 'flame' | 'help' | 'about'

const NAMES: readonly Route[] = ['home', 'annotate', 'flame', 'help', 'about']

export const ROUTES: { route: Route; label: string }[] = [
  { route: 'home', label: 'Home' },
  { route: 'annotate', label: 'Annotate' },
  { route: 'flame', label: 'Gene Lists for Flame' },
  { route: 'help', label: 'Help' },
  { route: 'about', label: 'About' },
]

/** The page of a location hash; an empty or unknown hash is the home page. */
export function parseHash(hash: string): Route {
  const name = hash.replace(/^#\/?/, '').split(/[/?]/)[0].toLowerCase()
  return (NAMES as readonly string[]).includes(name) ? (name as Route) : 'home'
}

export const hrefOf = (route: Route) => `#/${route}`

/**
 * URL to switch to when the app is opened at a plain path such as /help or /about (instead of #/help),
 * e.g. from an old bookmark or a link typed by hand; null when nothing needs to change. `base` is the
 * path the app is served under (import.meta.env.BASE_URL). The query string is kept.
 */
export function pathRedirect(pathname: string, search: string, hash: string, base = '/'): string | null {
  if (hash && hash !== '#' && hash !== '#/') return null
  const root = base.endsWith('/') ? base : `${base}/`
  if (!pathname.startsWith(root)) return null
  const name = pathname.slice(root.length).replace(/\/+$/, '').toLowerCase()
  if (!(NAMES as readonly string[]).includes(name)) return null
  return `${root}${search}${hrefOf(name as Route)}`
}

/** Current route, kept in sync with location.hash. */
export function useHashRoute(): Route {
  const [route, setRoute] = useState<Route>(() => parseHash(window.location.hash))
  useEffect(() => {
    const onChange = () => {
      setRoute(parseHash(window.location.hash))
      window.scrollTo(0, 0)
    }
    window.addEventListener('hashchange', onChange)
    return () => window.removeEventListener('hashchange', onChange)
  }, [])
  return route
}

/** Scroll to an element by id without touching location.hash (which holds the route). */
export function scrollToId(id: string) {
  const el = document.getElementById(id)
  if (!el) return
  el.scrollIntoView({ behavior: 'smooth', block: 'start' })
  // Move keyboard focus too, so screen-reader and keyboard users land on the section.
  if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '-1')
  el.focus({ preventScroll: true })
}
