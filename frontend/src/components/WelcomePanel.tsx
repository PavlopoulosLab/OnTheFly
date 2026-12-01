import { useState } from 'react'
import type { AppConfig, ExampleFile } from '../types'
import { groupExamples, unavailableReason } from './examples'
import { asset } from './Header'

/** Short group names for the example buttons of the start screen. */
const SHORT_GROUP: Record<string, string> = {
  PDF: 'PDF',
  'Office text': 'Word, OpenOffice, RTF',
  Spreadsheet: 'Spreadsheets',
  Text: 'Text, TSV, CSV',
  Image: 'Images (OCR)',
}

/** Shorter labels for the buttons: "MS Word (*.docx) example" → "MS Word (.docx)". */
export function shortExampleLabel(label: string): string {
  const pathway = /^Example image \d+: (.+?) \(WikiPathways (WP\d+)\)$/.exec(label)
  if (pathway) return `${pathway[1]} (${pathway[2]})`
  return label
    .replace(/\(\*\./g, '(.')
    .replace(/ example\b/i, '')
    .replace(/ \((\d+ sheets?|multiple sheets)\)$/, (_, n: string) => `, ${n === 'multiple sheets' ? 'several sheets' : n}`)
    .replace(/^OpenOffice\/LibreOffice/, 'OpenOffice')
    .replace(/^(Simple text|Tab delimited text|Comma delimited text) file/, (_, kind: string) =>
      kind === 'Simple text' ? 'Text' : kind === 'Tab delimited text' ? 'Tab-delimited' : 'Comma-delimited',
    )
}

interface WelcomePanelProps {
  config: AppConfig | null
  busy: boolean
  /** Bundled examples (GET /api/examples); null while loading. */
  examples: ExampleFile[] | null
  /** Opens an example as a new document; returns why it was refused, or null. */
  onExample: (file: string) => string | null
  /** Example files being converted right now. */
  loadingExamples: ReadonlySet<string>
}

/** One-click examples on the start screen, by file type. */
function ExampleButtons({ examples, onExample, loadingExamples, disabled }: {
  examples: ExampleFile[]
  onExample: (file: string) => string | null
  loadingExamples: ReadonlySet<string>
  disabled: boolean
}) {
  const [refusal, setRefusal] = useState<string | null>(null)
  const groups = groupExamples(examples)
  if (groups.length === 0) return null
  return (
    <section className="welcome-examples" aria-labelledby="welcome-examples-title">
      <h3 id="welcome-examples-title">Try an example</h3>
      <p className="hint">One click opens the example in its own tab and annotates it.</p>
      <dl className="welcome-examples-list">
        {groups.map((g) => (
          <div key={g.group} className="welcome-examples-row">
            <dt>{SHORT_GROUP[g.group] ?? g.group}</dt>
            <dd>
              {g.items.map((ex) => {
                const reason = unavailableReason(ex)
                const busy = loadingExamples.has(ex.file)
                return (
                  <button
                    key={ex.file}
                    type="button"
                    className="welcome-example"
                    disabled={disabled || !!reason || busy}
                    title={reason ? `${ex.label}: ${reason}` : `Open ${ex.label}`}
                    onClick={() => setRefusal(onExample(ex.file))}
                  >
                    {busy && <span className="spinner" aria-hidden="true" />}
                    {shortExampleLabel(ex.label)}
                  </button>
                )
              })}
            </dd>
          </div>
        ))}
      </dl>
      {refusal && (
        <p className="notice notice-error" role="alert">
          {refusal}
        </p>
      )}
    </section>
  )
}

/** Empty state of the viewer: what to do first, and the examples. */
export default function WelcomePanel({ config, busy, examples, onExample, loadingExamples }: WelcomePanelProps) {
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
          {examples && examples.length > 0 && (
            <ExampleButtons examples={examples} onExample={onExample} loadingExamples={loadingExamples} disabled={!config} />
          )}
          <ol className="steps">
            <li>
              <strong>Add documents</strong>: upload {config ? `up to ${config.maxFiles} files (${config.maxFileMB} MB each)` : 'files'},
              paste text, or open one of the examples above (also under <em>Examples</em> on the left). Every file opens
              in its own tab; the sheets of a spreadsheet get tabs of their own.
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
