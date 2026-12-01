import { hrefOf, ROUTES, type Route } from './route'

export const DEFAULT_FLAME_URL = 'https://flame-enrich.org'

/** Public asset URL that also works when the app is served under a sub-path. */
export const asset = (path: string) => `${import.meta.env.BASE_URL}${path}`

interface HeaderProps {
  route: Route
  flameUrl?: string
}

/** White header: logo (designed for a white background), navigation and a link to Flame 3.0. */
export default function Header({ route, flameUrl = DEFAULT_FLAME_URL }: HeaderProps) {
  return (
    <header className="site-header">
      <a className="brand" href={hrefOf('annotate')} aria-label="OnTheFly home">
        <img className="brand-logo" src={asset('logo.svg')} alt="OnTheFly" width={255} height={56} />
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
      <a className="flame-link" href={flameUrl} target="_blank" rel="noopener noreferrer">
        <img src={asset('flame-logo-small.png')} alt="" width={17} height={26} />
        <span>
          Flame 3.0<span className="visually-hidden"> (opens in a new tab)</span>
        </span>
      </a>
    </header>
  )
}
