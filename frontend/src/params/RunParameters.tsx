// "Parameters used" box at the top of each view (Document, Entities, Statistics): the annotation run of every
// document in the view's scope and the settings of the view itself, updated after every annotation run.
import { useState } from 'react'
import { reportText, type DocumentRun, type ParamItem, type RunReport } from './runParams'
import './params.css'

// Closed by default (it would take room from the document); opened or closed per view, remembered per browser.
const openKey = (view: string) => `otf.params.${view.toLowerCase()}.open`

function readOpen(view: string): boolean {
  try {
    return localStorage.getItem(openKey(view)) === '1'
  } catch {
    return false
  }
}

function saveOpen(view: string, open: boolean) {
  try {
    localStorage.setItem(openKey(view), open ? '1' : '0')
  } catch {
    /* storage unavailable: the box is simply closed next time */
  }
}

const STATUS_TEXT: Record<DocumentRun['status'], string> = {
  annotated: 'Annotated',
  annotating: 'Annotating…',
  'not annotated': 'Not annotated yet',
  failed: 'Annotation failed',
}

function Items({ items }: { items: ParamItem[] }) {
  return (
    <dl className="rp-list">
      {items.map((p) => (
        <div key={p.label} className="rp-item">
          <dt>{p.label}</dt>
          <dd>{p.value}</dd>
        </div>
      ))}
    </dl>
  )
}

function results(d: DocumentRun): string {
  if (d.status !== 'annotated') return STATUS_TEXT[d.status]
  return `${d.matches.toLocaleString()} matches · ${d.entities.toLocaleString()} entities (as in the Entities tab) · ${d.ambiguous.toLocaleString()} of them ambiguous`
}

interface RunParametersProps {
  /** Name of the view, e.g. "Document", used in the heading and in the copied text. */
  view: string
  report: RunReport
}

export default function RunParameters({ view, report }: RunParametersProps) {
  const [open, setOpen] = useState(() => readOpen(view))
  const [copied, setCopied] = useState<'ok' | 'failed' | null>(null)
  const { documents, common } = report
  const sharedOrganism = common.some((p) => p.label === 'Organism')
  const sharedTypes = common.some((p) => p.label === 'Entity types')
  const latest = documents.map((d) => d.annotatedAtIso).filter(Boolean).sort().pop()

  async function copy() {
    try {
      await navigator.clipboard.writeText(reportText(`OnTheFly · parameters used for the ${view} view`, report))
      setCopied('ok')
    } catch {
      setCopied('failed')
    }
  }

  return (
    <details
      className="rp"
      open={open}
      onToggle={(e) => {
        const now = (e.currentTarget as HTMLDetailsElement).open
        setOpen(now)
        saveOpen(view, now)
      }}
    >
      <summary>
        <span className="rp-title">Parameters used</span>
        <span className="rp-sub">
          {documents.length === 1 ? documents[0].organism : `${documents.length} documents`}
          {latest && <> · annotated {new Date(latest).toLocaleString()}</>}
        </span>
        <span className="rp-toggle" aria-hidden="true">
          {open ? 'Hide' : 'Show'}
        </span>
      </summary>
      <div className="rp-body">
        {documents.length === 1 ? (
          <Items
            items={[
              { label: 'Document', value: documents[0].name },
              { label: 'Text', value: documents[0].textSource },
              { label: 'Organism', value: documents[0].organism },
              { label: 'Entity types', value: documents[0].entityTypes },
              {
                label: 'Annotated',
                value: documents[0].annotatedAtIso ? `${documents[0].annotatedAt} · took ${documents[0].duration}` : STATUS_TEXT[documents[0].status],
              },
              { label: 'Results', value: `${results(documents[0])} · ${documents[0].pages} ${documents[0].pages === 1 ? 'page' : 'pages'}` },
              ...documents[0].warnings.map((w, i) => ({ label: i === 0 ? 'Warnings' : `Warning ${i + 1}`, value: w })),
            ]}
          />
        ) : (
          <div className="rp-table-wrap">
            <table className="rp-table">
              <thead>
                <tr>
                  <th scope="col">Document / sheet</th>
                  {!sharedOrganism && <th scope="col">Organism</th>}
                  {!sharedTypes && <th scope="col">Entity types</th>}
                  <th scope="col">Text</th>
                  <th scope="col">Annotated</th>
                  <th scope="col">Results</th>
                </tr>
              </thead>
              <tbody>
                {documents.map((d, i) => (
                  <tr key={`${d.name}-${i}`}>
                    <th scope="row">{d.name}</th>
                    {!sharedOrganism && <td>{d.organism}</td>}
                    {!sharedTypes && <td>{d.entityTypes}</td>}
                    <td>{d.textSource}</td>
                    <td>{d.annotatedAtIso ? `${d.annotatedAt} (${d.duration})` : STATUS_TEXT[d.status]}</td>
                    <td>{results(d)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Items items={common} />
        {report.view.length > 0 && (
          <>
            <h4 className="rp-heading">{view} view</h4>
            <Items items={report.view} />
          </>
        )}
        <div className="rp-actions">
          <button type="button" className="btn btn-small" onClick={() => void copy()}>
            Copy as text
          </button>
          <span role="status" className="rp-copied">
            {copied === 'ok' ? 'Copied.' : copied === 'failed' ? 'Copying is not allowed here; select the text instead.' : ''}
          </span>
        </div>
      </div>
    </details>
  )
}
