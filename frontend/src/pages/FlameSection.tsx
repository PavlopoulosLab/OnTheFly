// Help section stating that Flame 3.0 takes care of the functional enrichment (content from the Flame 3.0 README).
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
            OnTheFly sends the genes you select to Flame with one click, and Flame opens them in a new workspace where
            all of its analyses are available.
          </p>
          <p>
            Flame 3.0, “the bioscientist’s everyday toolkit”, is a free web application, also from the Pavlopoulos lab,
            that takes gene lists from data to interpretation. For the genes found by OnTheFly it offers:
          </p>
          <ul className="feature-list">
            <li>
              <strong>Functional enrichment</strong> with eight established tools (g:Profiler, STRING, Enrichr,
              WebGestalt, PANTHER, GeneCodis, Reactome and clusterProfiler) plus your own GMT gene sets, across more
              than 14,000 organisms, as over-representation analysis or as GSEA of ranked lists.
            </li>
            <li>
              <strong>Literature enrichment</strong> (PubMed, GeneSigDB, Rummagene) and cell types.
            </li>
            <li>
              <strong>Interaction networks</strong>: the STRING protein network with module detection and enrichment per
              module; networks can also be opened in STRING, Arena3D (3D multilayer networks) or NORMA.
            </li>
            <li>
              <strong>Regulators and drugs</strong>: transcription factors (ChEA3) and kinases (KEA3) behind a list, and
              drug and CRISPR signatures that mimic or reverse it (LINCS L1000).
            </li>
            <li>
              <strong>Interpretation and comparison</strong>: redundancy reduction of similar terms, functional themes
              and word clouds, comparison of lists and tools (consensus ranking, UpSet, heatmaps) and robustness checks.
            </li>
            <li>
              <strong>Publication-ready figures</strong>: dot and bar plots, heatmaps, networks, Sankey, chord and Circos
              views, KEGG maps with your genes coloured; export as PNG, SVG or PDF.
            </li>
            <li>
              <strong>Gene tools</strong>: annotate and clean lists, convert identifiers, find orthologs, compare lists.
            </li>
          </ul>
          <div className="table-wrap">
            <table className="doc-table">
              <caption>Where the analyses of OnTheFly 2.0 are now</caption>
              <thead>
                <tr>
                  <th scope="col">In OnTheFly 2.0</th>
                  <th scope="col">Now</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>Functional enrichment (g:Profiler)</td>
                  <td>Flame 3.0: eight enrichment tools, g:Profiler included, which can be compared side by side</td>
                </tr>
                <tr>
                  <td>Literature enrichment (aGOtool)</td>
                  <td>Flame 3.0: literature enrichment (PubMed, GeneSigDB, Rummagene)</td>
                </tr>
                <tr>
                  <td>Protein–protein interaction network (STRING)</td>
                  <td>Flame 3.0: STRING network with modules; every gene in OnTheFly also links to STRING</td>
                </tr>
                <tr>
                  <td>Protein–chemical network (STITCH)</td>
                  <td>No longer offered; chemical compounds link to PubChem</td>
                </tr>
              </tbody>
            </table>
          </div>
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
