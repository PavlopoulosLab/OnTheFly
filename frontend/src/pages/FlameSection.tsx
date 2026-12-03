// Help section stating that Flame 3.0 takes care of the functional enrichment.
import { asset } from '../components/Header'
import { ExtLink, Section } from './helpParts'

export default function FlameSection({ flameUrl }: { flameUrl: string }) {
  const flameHost = flameUrl.replace(/^https?:\/\//, '').replace(/\/$/, '')
  return (
    <Section id="help-flame" title="Functional enrichment with Flame 3.0" className="flame-feature">
      <div className="flame-feature-body">
        <a href={flameUrl} target="_blank" rel="noopener noreferrer" className="flame-feature-logo">
          <img src={asset('flame-logo.png')} alt="Flame 3.0 logo" width={97} height={147} />
        </a>
        <div>
          <p className="lead">
            <strong>
              <ExtLink href={flameUrl}>Flame 3.0</ExtLink> takes care of the functional enrichment analysis.
            </strong>{' '}
            OnTheFly sends the genes you select to Flame with one click, and Flame opens them in a new workspace.
          </p>
          <p>
            Flame, also from the Pavlopoulos lab, offers functional and literature enrichment with eight established tools,
            STRING networks, regulators and drug signatures, list comparison and publication-ready figures. It replaces the
            enrichment and network analyses of OnTheFly 2.0.
          </p>
          <p>
            <a className="btn btn-primary" href={flameUrl} target="_blank" rel="noopener noreferrer">
              Open Flame 3.0 ({flameHost})
            </a>
          </p>
        </div>
      </div>
    </Section>
  )
}
