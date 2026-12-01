import { useEffect, useState } from 'react'

/** Pages of the app, addressed as #/annotate, #/flame, #/help and #/about (no router library). */
export type Route = 'annotate' | 'flame' | 'help' | 'about'

export const ROUTES: { route: Route; label: string }[] = [
  { route: 'annotate', label: 'Annotate' },
  { route: 'flame', label: 'Flame lists' },
  { route: 'help', label: 'Help' },
  { route: 'about', label: 'About' },
]

export function parseHash(hash: string): Route {
  const name = hash.replace(/^#\/?/, '').split(/[/?]/)[0].toLowerCase()
  return name === 'help' || name === 'about' || name === 'flame' ? name : 'annotate'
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
  if (name !== 'help' && name !== 'about' && name !== 'annotate' && name !== 'flame') return null
  return `${root}${search}${hrefOf(name)}`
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
