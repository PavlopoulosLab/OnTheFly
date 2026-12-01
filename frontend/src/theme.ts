// Light / dark theme. Light is the default; the preference ("light", "dark" or "system") is kept in localStorage; the effective theme is
// written to <html data-theme="light|dark"> (index.html does this before the app loads, so there is no flash).
import { createContext, useCallback, useContext, useEffect, useState } from 'react'

export type ThemePref = 'system' | 'light' | 'dark'
export type Theme = 'light' | 'dark'

const KEY = 'onthefly-theme'
const QUERY = '(prefers-color-scheme: dark)'

/** The saved preference; light when nothing (or something unknown) is saved. */
export function readPref(): ThemePref {
  try {
    const v = localStorage.getItem(KEY)
    return v === 'dark' || v === 'system' ? v : 'light'
  } catch {
    return 'light'
  }
}

function savePref(pref: ThemePref) {
  try {
    if (pref === 'light') localStorage.removeItem(KEY)
    else localStorage.setItem(KEY, pref)
  } catch {
    /* private mode or blocked storage: the choice lasts for this page only */
  }
}

const systemTheme = (): Theme => (window.matchMedia?.(QUERY).matches ? 'dark' : 'light')

export function effectiveTheme(pref: ThemePref): Theme {
  return pref === 'system' ? systemTheme() : pref
}

function apply(theme: Theme) {
  document.documentElement.dataset.theme = theme
  document.documentElement.style.colorScheme = theme
}

/** Theme state for the app root: follows the OS while the preference is "system". */
export function useThemeState() {
  const [pref, setPrefState] = useState<ThemePref>(readPref)
  const [theme, setTheme] = useState<Theme>(() => effectiveTheme(readPref()))

  useEffect(() => {
    const next = effectiveTheme(pref)
    setTheme(next)
    apply(next)
    if (pref !== 'system' || !window.matchMedia) return
    const mq = window.matchMedia(QUERY)
    const onChange = () => {
      const t = mq.matches ? 'dark' : 'light'
      setTheme(t)
      apply(t)
    }
    mq.addEventListener?.('change', onChange)
    return () => mq.removeEventListener?.('change', onChange)
  }, [pref])

  const setPref = useCallback((p: ThemePref) => {
    savePref(p)
    setPrefState(p)
  }, [])

  return { pref, theme, setPref }
}

/** The effective theme, for components that draw their own colours (charts). */
export const ThemeContext = createContext<Theme>('light')
export const useTheme = () => useContext(ThemeContext)
