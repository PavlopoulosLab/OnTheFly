// Panel that sends genes/proteins to Flame 3.0, which performs the functional enrichment.
// The user ticks any number of annotated documents and worksheets, and can add intersections picked in an
// UpSet plot (genes shared by, or unique to, documents); all lists go to Flame in ONE request, so Flame opens
// ONE workspace holding all of them.

import { useEffect, useMemo, useState } from 'react'
import { ApiError, sendToFlame } from '../api'
import type { AppConfig, FlameResponse, LoadedDocument, Organism, ProteinInfo, RefKey } from '../types'
import { parseRefKey } from '../types'
import type { ExtraList, FlamePlan, FlameTarget, GeneSource, ListMode, TargetDocument } from './lists'
import {
  FLAME_MAX_IDS_PER_LIST,
  FLAME_MAX_LISTS,
  allTargets,
  defaultOrganism,
  flameRequestLists,
  flameTargets,
  genesOfTarget,
  groupByOrganism,
  planFlameLists,
} from './lists'
import { ocrKind } from '../components/OcrNotice'
import './flame.css'
import { FLAME_LOGO, writeWaitingPage } from './shared'
import {
  computeIntersections,
  describeIntersection,
  intersectionName,
  type IntersectionMode,
} from './upset'
import UpsetPlot from './UpsetPlot'

/** Columns shown in the UpSet plot before "Show all". */
const UPSET_COLUMNS = 30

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

interface Blocker {
  text: string
  /** 'hint': nothing to send yet; 'warn': the request as ticked cannot be sent. */
  kind: 'hint' | 'warn'
}

/** Why the current plan cannot be sent, or null when it can. */
function blockerOf(plan: FlamePlan, source: GeneSource, anyGeneSelected: boolean, organisms: Organism[]): Blocker | null {
  if (source === 'selected' && !anyGeneSelected)
    return { kind: 'hint', text: 'Select genes/proteins in the entity table first, or choose “All recognised genes”.' }
  if (plan.ticked.length === 0 && plan.extras.length === 0)
    return {
      kind: 'hint',
      text: source === 'selected' ? 'Tick at least one document or sheet that contains selected genes.' : 'Tick at least one document or sheet.',
    }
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
  /** Genes to send; null follows the default: the selection if any gene is selected, else all recognised genes. */
  const [sourceChoice, setSourceChoice] = useState<GeneSource | null>(null)
  /** Ticks the user set explicitly; other targets follow the default (ticked when of the default organism). */
  const [ticks, setTicks] = useState<Record<string, boolean>>({})
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<FlameResponse | null>(null)
  /** UpSet plot: what a column counts, its organism (when documents have several), the picked columns. */
  const [upsetMode, setUpsetMode] = useState<IntersectionMode>('exact')
  const [upsetTaxidChoice, setUpsetTaxidChoice] = useState<number | null>(null)
  const [chosen, setChosen] = useState<string[]>([])
  const [extraTicks, setExtraTicks] = useState<Record<string, boolean>>({})
  const [upsetLimit, setUpsetLimit] = useState(UPSET_COLUMNS)
  /** Explanation shown when a click cannot tick anything (e.g. a document without genes to send). */
  const [notice, setNotice] = useState<string | null>(null)
  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(null), 12000)
    return () => window.clearTimeout(timer)
  }, [notice])

  const anyGeneSelected = useMemo(() => [...selected].some((k) => parseRefKey(k).type > 0), [selected])
  const source: GeneSource = sourceChoice ?? (anyGeneSelected ? 'selected' : 'recognised')
  const defaultTaxid = useMemo(() => defaultOrganism(targets, selected), [targets, selected])
  const isTicked = (t: FlameTarget) => ticks[t.id] ?? t.taxid === defaultTaxid
  const counts = useMemo(
    () => new Map(targets.map((t) => [t.id, genesOfTarget(t, source, selected)])),
    [targets, source, selected],
  )
  const genesIn = (t: FlameTarget) => counts.get(t.id) ?? []
  const enabled = (t: FlameTarget) => genesIn(t).length > 0
  const on = (t: FlameTarget) => enabled(t) && isTicked(t)

  const tickedIds = useMemo(
    () => new Set(targets.filter((t) => (ticks[t.id] ?? t.taxid === defaultTaxid) && (counts.get(t.id)?.length ?? 0) > 0).map((t) => t.id)),
    [targets, ticks, defaultTaxid, counts],
  )
  // ---- UpSet plot: one set per document/sheet of one organism that has genes to send
  const upsetTaxid = upsetTaxidChoice ?? defaultTaxid
  const upsetSets = useMemo(
    () =>
      targets
        .filter((t) => t.taxid === upsetTaxid && (counts.get(t.id)?.length ?? 0) > 0)
        .map((t) => ({ id: t.id, name: t.name, genes: counts.get(t.id)! })),
    [targets, counts, upsetTaxid],
  )
  const intersections = useMemo(
    () => (upsetSets.length >= 2 ? computeIntersections(upsetSets, upsetMode) : []),
    [upsetSets, upsetMode],
  )
  const setNames = useMemo(() => new Map(upsetSets.map((x) => [x.id, x.name])), [upsetSets])
  const targetById = useMemo(() => new Map(targets.map((t) => [t.id, t])), [targets])
  /** Picked columns that still exist, as lists to send. */
  const extraLists = useMemo(() => {
    const byKey = new Map(intersections.map((c) => [c.key, c]))
    return chosen.flatMap((key) => {
      const c = byKey.get(key)
      if (!c || upsetTaxid === undefined) return []
      const list: ExtraList & { key: string } = {
        key,
        id: `x:${key}`,
        name: intersectionName(c.members, setNames, upsetMode),
        genes: c.genes,
        taxid: upsetTaxid,
        members: c.members.map((id) => targetById.get(id)!).filter(Boolean),
      }
      return [list]
    })
  }, [chosen, intersections, setNames, upsetMode, upsetTaxid, targetById])
  const tickedExtras = useMemo(() => extraLists.filter((x) => extraTicks[x.key] ?? true), [extraLists, extraTicks])
  const toggleColumn = (key: string) => {
    setNotice(null)
    setChosen((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]))
  }

  const plan = useMemo(
    () => planFlameLists(targets, selected, tickedIds, mode, source, tickedExtras),
    [targets, selected, tickedIds, mode, source, tickedExtras],
  )
  const requestLists = useMemo(() => flameRequestLists(plan), [plan])

  // A different selection, set of ticked documents/sheets or list mode makes the previous result out of date.
  const signature = useMemo(
    () => JSON.stringify([mode, source, upsetMode, plan.taxid ?? null, [...tickedIds], requestLists]),
    [mode, source, upsetMode, plan.taxid, tickedIds, requestLists],
  )
  useEffect(() => {
    setResult(null)
    setError(null)
  }, [signature])

  const blocker = blockerOf(plan, source, anyGeneSelected, organisms)
  const geneWord = source === 'selected' ? 'selected' : 'recognised' 

  const setTick = (ids: string[], value: boolean) =>
    setTicks((prev) => {
      const next = { ...prev }
      for (const id of ids) next[id] = value
      return next
    })
  /** Why a document/sheet cannot be ticked under the current gene source. */
  const whyEmpty = (name: string) =>
    source === 'selected'
      ? anyGeneSelected
        ? `“${name}” contains none of the genes you selected, so it has nothing to send. Select genes of this document in its Entities tab, or choose “All recognised genes” above to send every gene found in it.`
        : `No genes are selected yet. Select genes/proteins in the Entities tab (tick rows, or click genes in the document or the charts), or choose “All recognised genes” above to send every gene found in each document.`
      : `No gene or protein was recognised unambiguously in “${name}”, so there is nothing to send from it. Check its organism (Change organism…) or its Entities tab.`
  const selectAll = () => {
    if (!targets.some(enabled)) {
      setNotice(
        source === 'selected' && !anyGeneSelected
          ? whyEmpty('')
          : 'None of the documents/sheets has genes to send. Choose “All recognised genes” above, or select genes in the Entities tab.',
      )
      return
    }
    setNotice(null)
    setTick(targets.map((t) => t.id), true)
  }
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
        <label title={isEnabled ? t.name : `${t.name}: no ${geneWord} genes`}>
          <input
            type="checkbox"
            checked={on(t)}
            aria-disabled={!isEnabled}
            aria-label={t.name}
            data-target={t.id}
            onChange={(e) => {
              if (!isEnabled) {
                setNotice(whyEmpty(t.name))
                return
              }
              setNotice(null)
              setTick([t.id], e.target.checked)
            }}
          />
          <span className="fl-target-name">{label}</span>
          {ocrKind(t.doc.info) && (
            <span className="fl-ocr-tag" title="Text read by OCR (image recognition): some genes may be misread or missing">
              OCR
            </span>
          )}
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
            aria-disabled={sheetsEnabled.length === 0}
            aria-label={`${d.doc.info.name} (all sheets)`}
            data-workbook={d.doc.info.id}
            ref={(el) => {
              if (el) el.indeterminate = someOn && !allOn
            }}
            onChange={() => {
              if (sheetsEnabled.length === 0) {
                setNotice(whyEmpty(d.doc.info.name))
                return
              }
              setNotice(null)
              setTick(
                d.targets.map((t) => t.id),
                !allOn,
              )
            }}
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

      <fieldset className="fl-mode" disabled={sending}>
        <legend>Genes to send</legend>
        <label>
          <input
            type="radio"
            name="fl-source"
            checked={source === 'selected'}
            onChange={() => setSourceChoice('selected')}
          />
          Selected genes{' '}
          <span className="fl-muted">
            ({anyGeneSelected ? 'the genes you selected in the tables, hover cards or charts' : 'none selected yet'})
          </span>
        </label>
        <label>
          <input
            type="radio"
            name="fl-source"
            checked={source === 'recognised'}
            onChange={() => setSourceChoice('recognised')}
          />
          All recognised genes <span className="fl-muted">(every gene/protein recognised unambiguously in each document)</span>
        </label>
      </fieldset>

      {upsetSets.length >= 2 && (
        <details className="fl-upset" open>
          <summary>
            <strong>Compare documents</strong>{' '}
            <span className="fl-muted">
              UpSet plot of the {geneWord} genes: pick the genes shared by, or unique to, documents and send them as lists
            </span>
          </summary>
          <div className="fl-upset-body">
            {multiOrganism && (
              <label className="fl-upset-organism">
                Organism{' '}
                <select
                  value={upsetTaxid}
                  onChange={(e) => {
                    setUpsetTaxidChoice(Number(e.target.value))
                    setChosen([])
                  }}
                >
                  {groups.map((g) => (
                    <option key={g.taxid} value={g.taxid}>
                      {organismLabel(g.taxid, organisms)}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <div className="fl-upset-modes" role="radiogroup" aria-label="What a column counts">
              <span>Each column counts the genes found in</span>
              <label>
                <input type="radio" name="fl-upset-mode" checked={upsetMode === 'exact'} onChange={() => setUpsetMode('exact')} />
                exactly these documents <span className="fl-muted">(and in no other)</span>
              </label>
              <label>
                <input type="radio" name="fl-upset-mode" checked={upsetMode === 'atLeast'} onChange={() => setUpsetMode('atLeast')} />
                at least these documents <span className="fl-muted">(whatever else they are in)</span>
              </label>
            </div>
            <p className="fl-muted fl-upset-hint">
              Click a column to add its genes as a list to send (below); click it again to remove it.
            </p>
            <UpsetPlot
              rows={upsetSets.map((x) => ({ id: x.id, name: x.name, size: x.genes.length }))}
              columns={intersections.slice(0, upsetLimit).map((c) => ({
                key: c.key,
                members: c.members,
                size: c.genes.length,
                description: describeIntersection(c.members, setNames, upsetSets.length, upsetMode),
                preview:
                  c.genes.slice(0, 12).map(nameOf).join(', ') + (c.genes.length > 12 ? `, +${c.genes.length - 12} more` : ''),
              }))}
              selected={new Set(chosen)}
              onToggle={toggleColumn}
            />
            {intersections.length > upsetLimit && (
              <button type="button" className="fl-link" onClick={() => setUpsetLimit(intersections.length)}>
                Show all {intersections.length} combinations
              </button>
            )}
          </div>
        </details>
      )}

      <fieldset className="fl-targets" disabled={sending}>
        <legend>Documents and sheets</legend>
        {notice && (
          <div className="fl-notice" role="alert">
            <span className="fl-notice-icon" aria-hidden="true">
              i
            </span>
            <p>{notice}</p>
            <button type="button" className="fl-notice-close" aria-label="Close this message" onClick={() => setNotice(null)}>
              ×
            </button>
          </div>
        )}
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

      {extraLists.length > 0 && (
        <fieldset className="fl-targets fl-intersections" disabled={sending}>
          <legend>Intersections to send (from the UpSet plot)</legend>
          <div className="fl-bulk">
            <button type="button" className="fl-link" onClick={selectNone} title="Untick every document/sheet above">
              Send only the intersections
            </button>
            <button type="button" className="fl-link" onClick={() => setChosen([])}>
              Remove all
            </button>
          </div>
          <ul className="fl-target-list">
            {extraLists.map((x) => (
              <li key={x.key} className="fl-target">
                <label title={x.name}>
                  <input
                    type="checkbox"
                    checked={extraTicks[x.key] ?? true}
                    aria-label={x.name}
                    data-intersection={x.key}
                    onChange={(e) => setExtraTicks((prev) => ({ ...prev, [x.key]: e.target.checked }))}
                  />
                  <span className="fl-target-name">{x.name}</span>
                  {countBadge(x.genes.length)}
                  <button
                    type="button"
                    className="fl-remove"
                    aria-label={`Remove ${x.name}`}
                    title="Remove this intersection"
                    onClick={(e) => {
                      e.preventDefault()
                      toggleColumn(x.key)
                    }}
                  >
                    ×
                  </button>
                </label>
                {namesPreview(x.genes)}
              </li>
            ))}
          </ul>
        </fieldset>
      )}

      <fieldset className="fl-mode" disabled={sending}>
        <legend>Gene lists</legend>
        <label>
          <input type="radio" name="fl-mode" checked={mode === 'perTarget'} onChange={() => setMode('perTarget')} />
          One list per ticked document/sheet{extraLists.length > 0 ? ' or intersection' : ''}{' '}
          <span className="fl-muted">(named after it; only the {geneWord} genes found there)</span>
        </label>
        <label>
          <input type="radio" name="fl-mode" checked={mode === 'merged'} onChange={() => setMode('merged')} />
          One merged list{' '}
          <span className="fl-muted">
            (all {geneWord} genes of the ticked documents/sheets{extraLists.length > 0 ? ' and intersections' : ''}, without duplicates)
          </span>
        </label>
      </fieldset>

      <p className="fl-line fl-summary" aria-live="polite">
        <strong>{fmt(plan.genes.length)}</strong> {geneWord} {plan.genes.length === 1 ? 'gene/protein' : 'genes/proteins'} from{' '}
        {plural(plan.ticked.length, 'document/sheet', 'documents/sheets')}
        {plan.extras.length > 0 && <> and {plural(plan.extras.length, 'intersection', 'intersections')}</>}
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
