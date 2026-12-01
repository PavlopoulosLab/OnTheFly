import type { AppConfig } from '../types'
import { asset } from './Header'

/** Empty state of the viewer: what to do first. */
export default function WelcomePanel({ config, busy }: { config: AppConfig | null; busy: boolean }) {
  return (
    <div className="empty-state welcome">
      {busy ? (
        <>
          <span className="spinner spinner-lg" aria-hidden="true" />
          <h2>Preparing your document…</h2>
          <p>Files are converted to PDF on the server so that they keep their original layout. Large files and OCR can take a minute.</p>
        </>
      ) : (
        <>
          <h2>Find genes, chemicals, diseases and more in your documents</h2>
          <ol className="steps">
            <li>
              <strong>Add documents</strong>: upload {config ? `up to ${config.maxFiles} files (${config.maxFileMB} MB each)` : 'files'},
              paste text, or open one of the <em>Examples</em> on the left. Every file opens in its own tab; the sheets of
              a spreadsheet get tabs of their own.
            </li>
            <li>
              <strong>Read it with highlights</strong>: the document keeps its layout; hover over a highlighted term for
              links to databases.
            </li>
            <li>
              <strong>Review the entities</strong> in the <em>Entities</em> tab next to the document, all together or
              one tab per entity type: duplicates and ambiguous matches are grouped. The <em>Statistics</em> tab charts
              their frequencies and how similar your documents are.
            </li>
            <li className="steps-flame">
              <img src={asset('flame-logo-small.png')} alt="" width={20} height={30} />
              <span>
                <strong>Select genes and send them to Flame 3.0</strong> (from one or many documents at once), which
                takes care of the functional enrichment analysis.
              </span>
            </li>
          </ol>
          <p>
            <a href="#/help">Read the help</a> for supported formats and details.
          </p>
        </>
      )}
    </div>
  )
}
