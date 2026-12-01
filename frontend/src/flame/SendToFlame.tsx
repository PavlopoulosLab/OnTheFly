// Panel that sends the selected genes/proteins to Flame 3.0, which performs the functional enrichment.
// The user ticks any number of annotated documents and worksheets; all lists go to Flame in ONE request,
// so Flame opens ONE workspace holding all of them.

import { useEffect, useMemo, useState } from 'react'
import { ApiError, sendToFlame } from '../api'
import type { AppConfig, FlameResponse, LoadedDocument, Organism, ProteinInfo, RefKey } from '../types'
import { parseRefKey } from '../types'
import type { FlamePlan, FlameTarget, ListMode, TargetDocument } from './lists'
import {
  FLAME_MAX_IDS_PER_LIST,
  FLAME_MAX_LISTS,
  allTargets,
  defaultOrganism,
  flameRequestLists,
  flameTargets,
  groupByOrganism,
  planFlameLists,
  selectedGenesOf,
} from './lists'
import './flame.css'

/** Served from public/; BASE_URL keeps it working when the app is deployed under a sub-path. */
const FLAME_LOGO = `${import.meta.env.BASE_URL}flame-logo-small.png`

export interface SendToFlameProps {
  docs: LoadedDocument[]
  selected: ReadonlySet<RefKey>
  proteinInfo: Record<string, ProteinInfo>
  organisms: Organism[]
  config: AppConfig | null
}

const DEFAULT_FLAME_URL = 'https://flame-enrich.org'

/** Gene names previewed per document/sheet before "+n more". */
const MAX_NAMES = 8

const fmt = (n: number) => n.toLocaleString('en-US')
const plural = (n: number, one: string, many: string) => `${fmt(n)} ${n === 1 ? one : many}`

function organismLabel(taxid: number, organisms: Organism[]): string {
  const o = organisms.find((x) => x.taxid === taxid)
  if (!o) return `taxid ${taxid}`
  return o.common && o.common !== o.species ? `${o.species} (${o.common})` : o.species
}

/** Text shown in the new tab while the Flame workspace is being created. */
function writeWaitingPage(win: Window, lists: number) {
  try {
    win.document.title = 'Sending to Flame…'
    win.document.body.style.font = '16px system-ui, sans-serif'
    win.document.body.style.padding = '2rem'
    win.document.body.textContent = `Sending ${lists === 1 ? 'your gene list' : `${lists} gene lists`} to Flame 3.0…`
  } catch {
    /* the tab is not scriptable; it will still be redirected */
  }
}

interface Blocker {
  text: string
  /** 'hint': nothing to send yet; 'warn': the request as ticked cannot be sent. */
  kind: 'hint' | 'warn'
}

/** Why the current plan cannot be sent, or null when it can. */
function blockerOf(plan: FlamePlan, anyGeneSelected: boolean, organisms: Organism[]): Blocker | null {
  if (!anyGeneSelected) return { kind: 'hint', text: 'Select genes/proteins in the entity table first.' }
  if (plan.ticked.length === 0) return { kind: 'hint', text: 'Tick at least one document or sheet that contains selected genes.' }
  if (plan.taxid === undefined) {
    const names = plan.taxids.map((t) => organismLabel(t, organisms)).join(', ')
    return {
      kind: 'warn',
      text: `The ticked documents/sheets were annotated with different organisms (${names}). Flame analyses one organism at a time: tick documents/sheets of one organism only.`,
    }
  }
  if (organisms.length === 0) return { kind: 'hint', text: 'The list of organisms supported by Flame is not available yet.' }
  const organism = organisms.find((o) => o.taxid === plan.taxid)
  if (!organism)
    return {
      kind: 'warn',
      text: `These documents were annotated with a custom organism (taxid ${plan.taxid}) that is not in Flame's list of supported organisms, so they cannot be sent.`,
    }
  if (!organism.inFlame)
    return { kind: 'warn', text: `Flame 3.0 does not support ${organismLabel(plan.taxid, organisms)}, so these genes cannot be sent.` }
  if (plan.tooManyLists)
    return {
      kind: 'warn',
      text: `Flame accepts at most ${FLAME_MAX_LISTS} lists at a time and ${plan.lists.length} documents/sheets are ticked. Untick some, or send one merged list.`,
    }
  if (plan.oversized.length > 0) {
    const l = plan.oversized[0]
    return {
      kind: 'warn',
      text: `The list "${l.name}" has ${fmt(l.genes.length)} genes; Flame accepts at most ${fmt(FLAME_MAX_IDS_PER_LIST)} genes per list.`,
    }
  }
  return null
}

export default function SendToFlame({ docs, selected, proteinInfo, organisms, config }: SendToFlameProps) {
  const flameUrl = (config?.flameUrl || DEFAULT_FLAME_URL).replace(/\/+$/, '')
  const flameHost = flameUrl.replace(/^https?:\/\//, '')

  const documents = useMemo(() => flameTargets(docs), [docs])
  const targets = useMemo(() => allTargets(documents), [documents])
  const groups = useMemo(() => groupByOrganism(documents), [documents])

  const [mode, setMode] = useState<ListMode>('perTarget')
  /** Ticks the user set explicitly; other targets follow the default (ticked when of the default organism). */
  const [ticks, setTicks] = useState<Record<string, boolean>>({})
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<FlameResponse | null>(null)

  const defaultTaxid = useMemo(() => defaultOrganism(targets, selected), [targets, selected])
  const isTicked = (t: FlameTarget) => ticks[t.id] ?? t.taxid === defaultTaxid
  const counts = useMemo(() => new Map(targets.map((t) => [t.id, selectedGenesOf(t, selected)])), [targets, selected])
  const genesIn = (t: FlameTarget) => counts.get(t.id) ?? []
  const enabled = (t: FlameTarget) => genesIn(t).length > 0
  const on = (t: FlameTarget) => enabled(t) && isTicked(t)

  const tickedIds = useMemo(
    () => new Set(targets.filter((t) => (ticks[t.id] ?? t.taxid === defaultTaxid) && (counts.get(t.id)?.length ?? 0) > 0).map((t) => t.id)),
    [targets, ticks, defaultTaxid, counts],
  )
  const plan = useMemo(() => planFlameLists(targets, selected, tickedIds, mode), [targets, selected, tickedIds, mode])
  const requestLists = useMemo(() => flameRequestLists(plan), [plan])

  // A different selection, set of ticked documents/sheets or list mode makes the previous result out of date.
  const signature = useMemo(
    () => JSON.stringify([mode, plan.taxid ?? null, [...tickedIds], requestLists]),
    [mode, plan.taxid, tickedIds, requestLists],
  )
  useEffect(() => {
    setResult(null)
    setError(null)
  }, [signature])

  const anyGeneSelected = useMemo(() => [...selected].some((k) => parseRefKey(k).type > 0), [selected])
  const blocker = blockerOf(plan, anyGeneSelected, organisms)

  const setTick = (ids: string[], value: boolean) =>
    setTicks((prev) => {
      const next = { ...prev }
      for (const id of ids) next[id] = value
      return next
    })
  const selectAll = () => setTick(targets.map((t) => t.id), true)
  const selectNone = () => setTick(targets.map((t) => t.id), false)
  /** Ticks every document/sheet of one organism and unticks the others. */
  const selectOnly = (taxid: number) => setTicks(Object.fromEntries(targets.map((t) => [t.id, t.taxid === taxid])))

  const nameOf = (key: RefKey) => {
    const { id } = parseRefKey(key)
    return proteinInfo[id]?.name || id
  }

  async function send() {
    if (blocker || plan.taxid === undefined || requestLists.length === 0) return
    // Open the tab synchronously, inside the click handler, so popup blockers allow it.
    const win = window.open('', '_blank')
    if (win) writeWaitingPage(win, requestLists.length)
    setSending(true)
    setError(null)
    setResult(null)
    try {
      const res = await sendToFlame({ organism: plan.taxid, lists: requestLists })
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
        <img src={FLAME_LOGO} alt="Flame 3.0" className="fl-logo" width={42} height={64} />
      </a>
      <div>
        <h3 className="fl-title">Functional enrichment with Flame 3.0</h3>
        <p className="fl-intro">
          OnTheFly finds the genes and proteins; <strong>Flame 3.0</strong> (
          <a href={flameUrl} target="_blank" rel="noopener noreferrer">
            {flameHost}
          </a>
          ) performs the functional enrichment analysis.
        </p>
      </div>
    </div>
  )

  if (targets.length === 0) {
    return (
      <section className="fl" aria-label="Send to Flame">
        {header}
        <p className="fl-hint">Annotate a document, then select genes/proteins in the entity table to send them to Flame.</p>
      </section>
    )
  }

  const namesPreview = (keys: RefKey[]) => {
    if (keys.length === 0) return null
    const names = keys.map(nameOf)
    const shown = names.slice(0, MAX_NAMES).join(', ') + (names.length > MAX_NAMES ? `, +${names.length - MAX_NAMES} more` : '')
    return (
      <div className="fl-names" title={names.length > MAX_NAMES ? names.join(', ') : undefined}>
        {shown}
      </div>
    )
  }

  const countBadge = (n: number) => <span className="fl-count">{plural(n, 'gene', 'genes')}</span>

  const targetRow = (t: FlameTarget, label: string) => {
    const genes = genesIn(t)
    const isEnabled = genes.length > 0
    return (
      <li key={t.id} className={isEnabled ? 'fl-target' : 'fl-target fl-target-off'}>
        <label title={isEnabled ? t.name : `${t.name}: no selected genes`}>
          <input
            type="checkbox"
            checked={on(t)}
            disabled={!isEnabled}
            aria-label={t.name}
            data-target={t.id}
            onChange={(e) => setTick([t.id], e.target.checked)}
          />
          <span className="fl-target-name">{label}</span>
          {countBadge(genes.length)}
        </label>
        {namesPreview(genes)}
      </li>
    )
  }

  const documentRows = (d: TargetDocument) => {
    if (!d.isWorkbook) return targetRow(d.targets[0], d.targets[0].name)
    const sheetsEnabled = d.targets.filter(enabled)
    const allOn = sheetsEnabled.length > 0 && sheetsEnabled.every(on)
    const someOn = sheetsEnabled.some(on)
    const workbookGenes = new Set(d.targets.flatMap(genesIn)).size
    return (
      <li key={d.doc.info.id} className={sheetsEnabled.length ? 'fl-target fl-workbook' : 'fl-target fl-workbook fl-target-off'}>
        <label title={`${d.doc.info.name}: all ${d.targets.length} sheets`}>
          <input
            type="checkbox"
            checked={allOn}
            disabled={sheetsEnabled.length === 0}
            aria-label={`${d.doc.info.name} (all sheets)`}
            data-workbook={d.doc.info.id}
            ref={(el) => {
              if (el) el.indeterminate = someOn && !allOn
            }}
            onChange={() =>
              setTick(
                d.targets.map((t) => t.id),
                !allOn,
              )
            }
          />
          <span className="fl-target-name">{d.doc.info.name}</span>
          <span className="fl-muted fl-sheets">{plural(d.targets.length, 'sheet', 'sheets')}</span>
          {countBadge(workbookGenes)}
        </label>
        <ul className="fl-sheet-list">{d.targets.map((t) => targetRow(t, t.section?.name ?? t.name))}</ul>
      </li>
    )
  }

  const multiOrganism = groups.length > 1
  const listCount = plan.lists.length
  const buttonLabel = sending
    ? 'Sending to Flame…'
    : mode === 'merged'
      ? 'Send merged list to Flame'
      : listCount > 0
        ? `Send ${plural(listCount, 'list', 'lists')} to Flame`
        : 'Send lists to Flame'

  return (
    <section className="fl" aria-label="Send to Flame">
      {header}

      <p className="fl-line fl-muted">
        Tick the documents and sheets to send. All lists go to Flame at once and open together in one new Flame workspace
        (at most {FLAME_MAX_LISTS} lists and {fmt(FLAME_MAX_IDS_PER_LIST)} genes per list).
      </p>

      {multiOrganism && (
        <p className="fl-organism">
          Your documents were annotated with different organisms. Flame analyses one organism at a time, so send the
          documents/sheets of one organism per request.
        </p>
      )}

      <fieldset className="fl-targets" disabled={sending}>
        <legend>Documents and sheets</legend>
        <div className="fl-bulk">
          {!multiOrganism && (
            <button type="button" className="fl-link" onClick={selectAll}>
              Select all
            </button>
          )}
          <button type="button" className="fl-link" onClick={selectNone}>
            Select none
          </button>
        </div>
        {groups.map((g) => {
          const unsupported = organisms.length > 0 && !organisms.find((o) => o.taxid === g.taxid)?.inFlame
          return (
            <div key={g.taxid} className="fl-group">
              {multiOrganism && (
                <div className="fl-group-head">
                  <span>
                    <strong>{organismLabel(g.taxid, organisms)}</strong> <span className="fl-muted">taxid {g.taxid}</span>
                    {unsupported && <span className="fl-muted"> (not supported by Flame)</span>}
                  </span>
                  <button type="button" className="fl-link" onClick={() => selectOnly(g.taxid)}>
                    Select only these
                  </button>
                </div>
              )}
              <ul className="fl-target-list">{g.documents.map(documentRows)}</ul>
            </div>
          )
        })}
      </fieldset>

      <fieldset className="fl-mode" disabled={sending}>
        <legend>Gene lists</legend>
        <label>
          <input type="radio" name="fl-mode" checked={mode === 'perTarget'} onChange={() => setMode('perTarget')} />
          One list per ticked document/sheet <span className="fl-muted">(named after it; only the selected genes found there)</span>
        </label>
        <label>
          <input type="radio" name="fl-mode" checked={mode === 'merged'} onChange={() => setMode('merged')} />
          One merged list <span className="fl-muted">(all selected genes of the ticked documents/sheets, without duplicates)</span>
        </label>
      </fieldset>

      <p className="fl-line fl-summary" aria-live="polite">
        <strong>{fmt(plan.genes.length)}</strong> selected {plan.genes.length === 1 ? 'gene/protein' : 'genes/proteins'} from{' '}
        {plural(plan.ticked.length, 'document/sheet', 'documents/sheets')}
        {plan.taxid !== undefined && (
          <>
            {' '}
            · {organismLabel(plan.taxid, organisms)} <span className="fl-muted">(taxid {plan.taxid}, as used for annotation)</span>
          </>
        )}
        .
        {plan.notSent.length > 0 && (
          <span className="fl-muted">
            {' '}
            {plural(plan.notSent.length, 'other selected gene is', 'other selected genes are')} not in the ticked
            documents/sheets and will not be sent.
          </span>
        )}
      </p>

      {blocker?.kind === 'warn' && (
        <p className="fl-warn" role="status">
          {blocker.text}
        </p>
      )}

      <div className="fl-actions">
        <button type="button" className="fl-send" onClick={send} disabled={sending || blocker !== null}>
          <img src={FLAME_LOGO} alt="" aria-hidden="true" className="fl-send-icon" />
          {buttonLabel}
        </button>
        {blocker?.kind === 'hint' && !sending && <span className="fl-reason">{blocker.text}</span>}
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
                  {l.size !== undefined && <span className="fl-muted"> ({plural(l.size, 'gene', 'genes')})</span>}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  )
}
