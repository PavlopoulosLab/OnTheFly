// About page, adapted from about.R of OnTheFly 2.0 (features that moved to Flame 3.0 and the cookie banner are dropped).
import { asset, DEFAULT_FLAME_URL } from '../components/Header'
import { useTheme } from '../theme'
import type { AppConfig } from '../types'
import { ExtLink, OnTheFlyCitations } from './helpParts'
import { displayVersion } from '../version'

/** "Latest Update:" with the date and time of the latest update (set when the app is built). */
export function LatestUpdate() {
  const iso = typeof __LATEST_UPDATE__ === 'string' ? __LATEST_UPDATE__ : ''
  const date = new Date(iso)
  if (!iso || Number.isNaN(date.getTime())) return null
  const text = date.toLocaleString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZoneName: 'short',
  })
  return (
    <p className="about-updated">
      <strong>Latest Update:</strong> <time dateTime={iso}>{text}</time>
    </p>
  )
}

export default function About({ config }: { config: AppConfig | null }) {
  const flameUrl = config?.flameUrl || DEFAULT_FLAME_URL
  const theme = useTheme()
  const retention = config?.retentionHours ?? 24

  return (
    <article className="doc-page about-page">
      <header className="doc-hero about-hero">
        <img src={asset(theme === 'dark' ? 'logo-dark.svg' : 'logo.svg')} alt="OnTheFly" className="about-logo" width={364} height={80} />
        <div>
          <h1>About OnTheFly{config?.version ? ` ${displayVersion(config.version)}` : ''}</h1>
          <p className="lead">
            OnTheFly is a text-mining web application that recognises biological entities in documents, shows them in
            the original layout with links to databases, and hands the genes over to Flame 3.0 for enrichment analysis.
          </p>
          <LatestUpdate />
        </div>
      </header>

      <section className="doc-section" aria-labelledby="about-team">
        <h2 id="about-team">Team</h2>
        <p>
          OnTheFly is developed and maintained by the{' '}
          <ExtLink href="https://www.pavlopouloslab.info/">Bioinformatics and Integrative Biology Lab</ExtLink> at the{' '}
          <ExtLink href="https://www.fleming.gr">Biomedical Sciences Research Center “Alexander Fleming”</ExtLink>,
          Greece.
        </p>
        <h3>Contact</h3>
        <p>
          For questions, suggestions or bug reports, write to Georgios A. Pavlopoulos (pavlopoulos[at]fleming[dot]gr) or
          open an issue on <ExtLink href="https://github.com/PavlopoulosLab/OnTheFly">GitHub</ExtLink>.
        </p>
      </section>

      <section className="doc-section" aria-labelledby="about-flame">
        <h2 id="about-flame">Enrichment analysis: Flame 3.0</h2>
        <div className="about-flame">
          <img src={asset('flame-logo-small.png')} alt="Flame 3.0 logo" width={53} height={80} />
          <p>
            Functional enrichment, literature enrichment and interaction networks, which were part of OnTheFly 2.0, are
            now done by <ExtLink href={flameUrl}>Flame 3.0</ExtLink>, the lab’s toolkit for gene list analysis. Select
            genes in OnTheFly and send them to Flame with one click. <a href="#/help">Read more in the help</a>.
          </p>
        </div>
      </section>

      <section className="doc-section" aria-labelledby="about-code">
        <h2 id="about-code">Source code and licence</h2>
        <p>
          The source code of OnTheFly is available at{' '}
          <ExtLink href="https://github.com/PavlopoulosLab/OnTheFly">github.com/PavlopoulosLab/OnTheFly</ExtLink>. It is
          free software, released under the{' '}
          <ExtLink href="https://www.gnu.org/licenses/gpl-3.0.html">GNU General Public License v3.0</ExtLink>.
        </p>
      </section>

      <section className="doc-section" aria-labelledby="about-related">
        <h2 id="about-related">Related software</h2>
        <ul>
          <li>
            <ExtLink href="https://flame-enrich.org">Flame 3.0</ExtLink>: functional and literature enrichment,
            networks, regulators and drugs for gene lists.
          </li>
          <li>
            <ExtLink href="https://extract.jensenlab.org/">EXTRACT</ExtLink>: interactive extraction of biological
            metadata.
          </li>
          <li>
            <ExtLink href="https://github.com/larsjuhljensen/tagger">Tagger</ExtLink>: the JensenLab text-mining engine
            that OnTheFly uses to recognise entities.
          </li>
          <li>
            <ExtLink href="http://reflect.ws/">Reflect</ExtLink>: text mining of biological terms in web pages.
          </li>
          <li>
            <ExtLink href="https://string-db.org/">STRING</ExtLink>: protein–protein interaction networks; used for gene
            names and descriptions.
          </li>
        </ul>
      </section>

      <section className="doc-section" aria-labelledby="about-cite">
        <h2 id="about-cite">Cite OnTheFly</h2>
        <p>If you find OnTheFly useful in your work, please cite:</p>
        <OnTheFlyCitations />
      </section>

      <section className="doc-section" aria-labelledby="about-privacy">
        <h2 id="about-privacy">Privacy</h2>
        <p>
          OnTheFly has no user accounts and uses no cookies or third-party trackers. The server keeps your documents only
          to convert and display them and deletes them after {retention} {retention === 1 ? 'hour' : 'hours'}; like any web server it logs the date and time of
          requests and the amount of data transferred, to keep the service running and secure. These data are accessed
          only by the administrators and are not passed to other organisations. Document text is sent to the JensenLab
          tagger for entity recognition, and the gene lists you choose to send go to Flame 3.0. See the{' '}
          <a href="#/help">help page</a> for details. Your rights under{' '}
          <ExtLink href="https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX%3A32016R0679">Regulation (EU) 2016/679 (GDPR)</ExtLink>{' '}
          apply; contact the administrators to exercise them.
        </p>
      </section>
    </article>
  )
}
