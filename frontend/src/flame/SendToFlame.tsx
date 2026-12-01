// Panel that sends the selected genes/proteins to Flame 3.0, which performs the functional enrichment.

import { useEffect, useMemo, useState } from 'react'
import { ApiError, sendToFlame } from '../api'
import type { AppConfig, FlameResponse, LoadedDocument, Organism, ProteinInfo, RefKey } from '../types'
import { parseRefKey } from '../types'
import type { ListMode } from './lists'
import { documentOrganisms, genesPerDocument, planFlameLists } from './lists'
import './flame.css'

/** Served from public/; BASE_URL keeps it working when the app is deployed under a sub-path. */
const FLAME_LOGO = `${import.meta.env.BASE_URL}flame-logo.png`

export interface SendToFlameProps {
  docs: LoadedDocument[]
  selected: ReadonlySet<RefKey>
  proteinInfo: Record<string, ProteinInfo>
  organisms: Organism[]
  config: AppConfig | null
}

const DEFAULT_FLAME_URL = 'https://flame-enricher.org'

/** Gene names shown in the per-document breakdown before "+n more". */
const MAX_NAMES = 12

function organismLabel(taxid: number, organisms: Organism[]): string {
  const o = organisms.find((x) => x.taxid === taxid)
  if (!o) return `taxid ${taxid}`
  return o.common && o.common !== o.species ? `${o.species} (${o.common})` : o.species
}

/** Text shown in the new tab while the Flame workspace is being created. */
function writeWaitingPage(win: Window) {
  try {
    win.document.title = 'Sending to Flame…'
    win.document.body.style.font = '16px system-ui, sans-serif'
    win.document.body.style.padding = '2rem'
    win.document.body.textContent = 'Sending your gene list to Flame 3.0…'
  } catch {
    /* the tab is not scriptable; it will still be redirected */
  }
}

export default function SendToFlame({ docs, selected, proteinInfo, organisms, config }: SendToFlameProps) {
  const flameUrl = (config?.flameUrl || DEFAULT_FLAME_URL).replace(/\/+$/, '')
  const flameHost = flameUrl.replace(/^https?:\/\//, '')

  const perDoc = useMemo(() => genesPerDocument(docs), [docs])
  const docTaxids = useMemo(() => documentOrganisms(perDoc), [perDoc])

  const [mode, setMode] = useState<ListMode>('perDocument')
  const [chosenTaxid, setChosenTaxid] = useState<number | null>(null)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<FlameResponse | null>(null)

  // The organism defaults to the one most documents were annotated with; a stale choice falls back to it.
  const taxid = chosenTaxid !== null && docTaxids.includes(chosenTaxid) ? chosenTaxid : docTaxids[0]
  const plan = useMemo(
    () => (taxid === undefined ? null : planFlameLists(perDoc, selected, taxid, mode)),
    [perDoc, selected, taxid, mode],
  )

  // A new selection makes the previous link and error out of date.
  useEffect(() => {
    setError(null)
  }, [selected, mode, taxid])

  const organism = taxid === undefined ? undefined : organisms.find((o) => o.taxid === taxid)
  const unsupported = organism?.inFlame === false
  const geneCount = plan?.genes.length ?? 0

  const nameOf = (key: RefKey) => {
    const { id } = parseRefKey(key)
    return proteinInfo[id]?.name || id
  }

  async function send() {
    if (!plan || taxid === undefined || plan.lists.length === 0) return
    // Open the tab synchronously, inside the click handler, so popup blockers allow it.
    const win = window.open('', '_blank')
    if (win) writeWaitingPage(win)
    setSending(true)
    setError(null)
    setResult(null)
    try {
      const res = await sendToFlame({ organism: taxid, lists: plan.lists })
      setResult(res)
      if (win && !win.closed) {
        win.opener = null // the Flame page must not be able to script OnTheFly
        win.location.href = res.url
      }
    } catch (e) {
      if (win && !win.closed) win.close()
      setError(e instanceof ApiError ? e.message : 'Sending to Flame failed. Please try again.')
    } finally {
      setSending(false)
    }
  }

  const header = (
    <div className="fl-head">
      <a href={flameUrl} target="_blank" rel="noopener noreferrer" className="fl-logo-link" title={`Open Flame 3.0 (${flameHost})`}>
        <img src={FLAME_LOGO} alt="Flame 3.0" className="fl-logo" />
      </a>
      <div>
        <h3 className="fl-title">Functional enrichment with Flame 3.0</h3>
        <p className="fl-intro">
          OnTheFly finds the genes and proteins in your documents; <strong>Flame 3.0</strong> takes care of the functional
          enrichment analysis. Selected genes are sent to{' '}
          <a href={flameUrl} target="_blank" rel="noopener noreferrer">
            {flameHost}
          </a>
          , which opens them in a new workspace.
        </p>
      </div>
    </div>
  )

  if (perDoc.length === 0) {
    return (
      <section className="fl" aria-label="Send to Flame">
        {header}
        <p className="fl-hint">Annotate a document, then select genes/proteins in the entity table to send them to Flame.</p>
      </section>
    )
  }

  const docsOfOrganism = plan?.breakdown ?? []
  const nonEmptyDocs = docsOfOrganism.filter((b) => b.selected.length > 0).length
  const disabledReason =
    taxid === undefined
      ? 'No organism.'
      : unsupported
        ? `Flame 3.0 does not support ${organismLabel(taxid, organisms)}, so these genes cannot be sent.`
        : geneCount === 0
          ? 'Select at least one gene/protein in the entity table.'
          : null

  return (
    <section className="fl" aria-label="Send to Flame">
      {header}

      {docTaxids.length > 1 && taxid !== undefined && (
        <div className="fl-organism">
          <p>
            Your documents were annotated with different organisms. Flame analyses one organism at a time, so only the
            genes of the chosen organism (from the documents annotated with it) are sent.
          </p>
          <label>
            Organism{' '}
            <select value={taxid} onChange={(e) => setChosenTaxid(Number(e.target.value))}>
              {docTaxids.map((t) => (
                <option key={t} value={t}>
                  {organismLabel(t, organisms)}
                  {organisms.find((o) => o.taxid === t)?.inFlame === false ? ' (not supported by Flame)' : ''}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
      {docTaxids.length === 1 && taxid !== undefined && (
        <p className="fl-line">
          Organism: <strong>{organismLabel(taxid, organisms)}</strong>{' '}
          <span className="fl-muted">(taxid {taxid}, as used for annotation)</span>
        </p>
      )}

      <p className="fl-line" aria-live="polite">
        <strong>{geneCount}</strong> selected {geneCount === 1 ? 'gene/protein' : 'genes/proteins'} will be sent
        {mode === 'perDocument' && geneCount > 0 && (
          <>
            {' '}
            in {nonEmptyDocs} {nonEmptyDocs === 1 ? 'list' : 'lists'}
          </>
        )}
        .
        {plan && plan.skipped.length > 0 && (
          <span className="fl-muted">
            {' '}
            {plan.skipped.length} other selected {plan.skipped.length === 1 ? 'gene is' : 'genes are'} not in a document
            annotated with this organism and will not be sent.
          </span>
        )}
      </p>

      {docsOfOrganism.length > 0 && (
        <table className="fl-breakdown">
          <caption className="fl-sr-only">Selected genes per document</caption>
          <thead>
            <tr>
              <th scope="col">Document</th>
              <th scope="col" className="fl-num">
                Selected genes
              </th>
              <th scope="col">Genes</th>
            </tr>
          </thead>
          <tbody>
            {docsOfOrganism.map((b) => {
              const names = b.selected.map(nameOf)
              return (
                <tr key={b.doc.info.id} className={b.selected.length ? undefined : 'fl-empty-row'}>
                  <td>{b.doc.info.name}</td>
                  <td className="fl-num">{b.selected.length}</td>
                  <td className="fl-names" title={names.length > MAX_NAMES ? names.join(', ') : undefined}>
                    {names.length === 0
                      ? '—'
                      : names.slice(0, MAX_NAMES).join(', ') + (names.length > MAX_NAMES ? `, +${names.length - MAX_NAMES} more` : '')}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}

      <fieldset className="fl-mode">
        <legend>Gene lists</legend>
        <label>
          <input type="radio" name="fl-mode" checked={mode === 'perDocument'} onChange={() => setMode('perDocument')} />
          One list per document <span className="fl-muted">(named after the document; its selected genes only)</span>
        </label>
        <label>
          <input type="radio" name="fl-mode" checked={mode === 'merged'} onChange={() => setMode('merged')} />
          One merged list <span className="fl-muted">(all selected genes together)</span>
        </label>
      </fieldset>

      <div className="fl-actions">
        <button type="button" className="fl-send" onClick={send} disabled={sending || disabledReason !== null}>
          <img src={FLAME_LOGO} alt="" aria-hidden="true" className="fl-send-icon" />
          {sending ? 'Sending to Flame…' : geneCount ? `Send ${geneCount} ${geneCount === 1 ? 'gene' : 'genes'} to Flame` : 'Send genes to Flame'}
        </button>
        {disabledReason && !sending && <span className="fl-reason">{disabledReason}</span>}
        {!unsupported && organism === undefined && taxid !== undefined && organisms.length > 0 && (
          <span className="fl-muted">This organism is not in OnTheFly's list; Flame may not support it.</span>
        )}
      </div>

      {error && (
        <p className="fl-error" role="alert">
          {error}
        </p>
      )}
      {result && (
        <div className="fl-result" role="status">
          <p>
            Your Flame workspace is ready:{' '}
            <a href={result.url} target="_blank" rel="noopener noreferrer">
              {result.url}
            </a>
          </p>
          {result.lists.length > 0 && (
            <ul>
              {result.lists.map((l) => (
                <li key={l.name}>
                  {l.name}
                  {l.size !== undefined && <span className="fl-muted"> ({l.size} genes)</span>}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  )
}
