import type { Theme, ThemePref } from '../theme'
import { hrefOf, ROUTES, type Route } from './route'

export const DEFAULT_FLAME_URL = 'https://flame-enrich.org'

/** Public asset URL that also works when the app is served under a sub-path. */
export const asset = (path: string) => `${import.meta.env.BASE_URL}${path}`

interface HeaderProps {
  route: Route
  flameUrl?: string
  theme: Theme
  themePref: ThemePref
  onThemePref: (pref: ThemePref) => void
}

// Light (the default) → Dark → System (follow the computer) → Light.
const NEXT_PREF: Record<ThemePref, ThemePref> = { light: 'dark', dark: 'system', system: 'light' }
const PREF_LABEL: Record<ThemePref, string> = { system: 'System', light: 'Light', dark: 'Dark' }
const PREF_ICON: Record<ThemePref, string> = { system: '◐', light: '☀', dark: '☾' }

/** Header: logo (light or dark version), navigation, light/dark switch and a link to Flame 3.0. */
export default function Header({ route, flameUrl = DEFAULT_FLAME_URL, theme, themePref, onThemePref }: HeaderProps) {
  return (
    <header className="site-header">
      <a className="brand" href={hrefOf('annotate')} aria-label="OnTheFly home">
        <img className="brand-logo" src={asset(theme === 'dark' ? 'logo-dark.svg' : 'logo.svg')} alt="OnTheFly" width={255} height={56} />
      </a>
      <nav className="site-nav" aria-label="Main">
        <ul>
          {ROUTES.map(({ route: r, label }) => (
            <li key={r}>
              <a href={hrefOf(r)} aria-current={route === r ? 'page' : undefined}>
                {label}
              </a>
            </li>
          ))}
        </ul>
      </nav>
      <button
        type="button"
        className="theme-toggle"
        onClick={() => onThemePref(NEXT_PREF[themePref])}
        title={`Theme: ${PREF_LABEL[themePref]}${themePref === 'system' ? ` (${theme})` : ''}. Click for ${PREF_LABEL[NEXT_PREF[themePref]]}.`}
        aria-label={`Colour theme: ${PREF_LABEL[themePref]}${themePref === 'system' ? `, currently ${theme}` : ''}. Switch to ${PREF_LABEL[NEXT_PREF[themePref]]}`}
      >
        <span aria-hidden="true">{PREF_ICON[themePref]}</span>
        <span className="theme-toggle-label">{PREF_LABEL[themePref]}</span>
      </button>
      <a className="flame-link" href={flameUrl} target="_blank" rel="noopener noreferrer">
        <img src={asset('flame-logo-small.png')} alt="" width={17} height={26} />
        <span>
          Flame 3.0<span className="visually-hidden"> (opens in a new tab)</span>
        </span>
      </a>
    </header>
  )
}
