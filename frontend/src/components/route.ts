import { useEffect, useState } from 'react'

/** Pages of the app, addressed as #/annotate, #/help and #/about (no router library). */
export type Route = 'annotate' | 'help' | 'about'

export const ROUTES: { route: Route; label: string }[] = [
  { route: 'annotate', label: 'Annotate' },
  { route: 'help', label: 'Help' },
  { route: 'about', label: 'About' },
]

export function parseHash(hash: string): Route {
  const name = hash.replace(/^#\/?/, '').split(/[/?]/)[0].toLowerCase()
  return name === 'help' || name === 'about' ? name : 'annotate'
}

export const hrefOf = (route: Route) => `#/${route}`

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
