// Sortable, searchable table of the entities found in one document, one worksheet or all documents, with
// selection. Tabs: "All sources" plus one per category group with matches; every tab is the same table restricted
// to that group, and Select all / Select none / CSV act on the rows visible in the current tab.

import type { KeyboardEvent } from 'react'
import { memo, useCallback, useDeferredValue, useEffect, useId, useMemo, useRef, useState } from 'react'
import { CATEGORY_BY_KEY, categoryOf, isGene } from '../categories'
import { displayId, linksFor, sourceLink } from '../links'
import { targetName } from '../sections'
import type { CategoryKey, DocumentSection, EntityRef, LoadedDocument, ProteinInfo, RefKey, SelectionProps } from '../types'
import { parseRefKey, refKey } from '../types'
import type { ParamItem } from '../params/runParams'
import type { Mention } from './grouping'
import { annotationFile, flattenDocument, type AnnotationFormat } from './annotationExport'
import { mapGenes } from '../api'
import { ProgressBar } from '../components/Progress'
import { geneFile, geneRows, mainTaxid, mappedGeneFile, ORTHOLOG_ORGANISMS, type GeneFormat, type MappedGeneFormat } from './geneExport'
import { groupEntities } from './grouping'
import type { EntityRow, SortKey, SortState } from './rows'
import {
  allSelectableKeys,
  buildRows,
  candidateName,
  filterRows,
  formatSurfaces,
  rowsToCsv,
  selectAllKeys,
  shownCandidates,
  sortRows,
} from './rows'
import type { TabId } from './tabs'
import { csvFileName, tabCategories, tabSlug, tabsFor } from './tabs'
import './tables.css'

export interface EntityTableProps extends SelectionProps {
  docs: LoadedDocument[]
  /** null = all documents (adds a Documents column). */
  scopeDocId: string | null
  /** One worksheet of the scoped document; null = the whole document. Ignored when scopeDocId is null. */
  scopeSection: DocumentSection | null
  proteinInfo: Record<string, ProteinInfo>
  onFocusMention: (m: Mention) => void
  /** Receives the table's settings (tab, search, sorting…) for the "Parameters used" box. */
  onViewParams?: (items: ParamItem[]) => void
}

const SORT_LABELS: Record<SortKey, string> = {
  name: 'Name',
  category: 'Category',
  identifier: 'Identifier',
  matched: 'Matched text',
  mentions: 'Mentions',
  documents: 'Documents',
}

/** Rows rendered at first; more on request (keeps thousands of entities responsive without virtualisation). */
const PAGE_SIZE = 250
/** Surface forms shown in the Matched text cell before "+n more". */
const MAX_SURFACES = 4

const DEFAULT_SORT: SortState = { key: 'mentions', dir: 'desc' }
/** Numeric columns start descending, text columns ascending. */
const NUMERIC: ReadonlySet<SortKey> = new Set<SortKey>(['mentions', 'documents'])

/** Keeps a ref pointing at the latest value, so memoised callbacks can stay stable. */
function useLatest<T>(value: T) {
  const ref = useRef(value)
  ref.current = value
  return ref
}

export default function EntityTable({
  docs,
  scopeDocId,
  scopeSection,
  proteinInfo,
  onFocusMention,
  selected,
  onSelect,
  onViewParams,
}: EntityTableProps) {
  const showDocs = scopeDocId === null
  // A sheet only makes sense within one document. Keyed on its fields so a re-created but equal object does
  // not regroup everything.
  const sheetName = showDocs ? undefined : scopeSection?.name
  const sheetFirst = showDocs ? undefined : scopeSection?.firstPage
  const sheetLast = showDocs ? undefined : scopeSection?.lastPage
  const sheet = useMemo<DocumentSection | null>(
    () => (sheetName === undefined ? null : { name: sheetName, firstPage: sheetFirst!, lastPage: sheetLast! }),
    [sheetName, sheetFirst, sheetLast],
  )
  /** Identifies the scope (document / sheet / all) for the remembered tab. */
  const scopeKey = `${scopeDocId ?? '*'}|${sheet ? `${sheet.firstPage}-${sheet.lastPage}` : '*'}`

  const groups = useMemo(() => groupEntities(docs, scopeDocId, sheet), [docs, scopeDocId, sheet])
  const rows = useMemo(() => buildRows(groups, docs, proteinInfo), [groups, docs, proteinInfo])
  const scopeDoc = showDocs ? undefined : docs.find((d) => d.info.id === scopeDocId)

  // --- tabs (remembered per scope) ---------------------------------------
  const tabs = useMemo(() => tabsFor(rows), [rows])
  const [tabByScope, setTabByScope] = useState<ReadonlyMap<string, TabId>>(() => new Map())
  const remembered = tabByScope.get(scopeKey) ?? 'all'
  // A remembered tab whose group has no matches in this scope (any more) falls back to All.
  const activeTab: TabId = tabs.some((t) => t.id === remembered) ? remembered : 'all'
  const activeTabInfo = tabs.find((t) => t.id === activeTab)!
  const shown = tabCategories(activeTab)
  const selectTab = useCallback((id: TabId) => setTabByScope((m) => new Map(m).set(scopeKey, id)), [scopeKey])

  // --- search and sort ----------------------------------------------------
  const [query, setQuery] = useState('')
  const deferredQuery = useDeferredValue(query)
  const [sort, setSort] = useState<SortState>(DEFAULT_SORT)
  const [includeAmbiguous, setIncludeAmbiguous] = useState(false)
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set())
  const [limit, setLimit] = useState(PAGE_SIZE)
  // Which mention of each group was focused last (index into group.mentions).
  const [cursors, setCursors] = useState<ReadonlyMap<string, number>>(() => new Map())

  const visible = useMemo(() => sortRows(filterRows(rows, shown, deferredQuery), sort), [rows, shown, deferredQuery, sort])

  // Show the first page again whenever the filtered set changes.
  useEffect(() => setLimit(PAGE_SIZE), [activeTab, deferredQuery, scopeKey])
  // Mention cursors index into the scope's mentions; start over in another scope.
  useEffect(() => setCursors(new Map()), [scopeKey])

  // --- selection ------------------------------------------------------------
  const targetKeys = useMemo(() => selectAllKeys(visible, shown, includeAmbiguous), [visible, shown, includeAmbiguous])
  const clearableKeys = useMemo(() => allSelectableKeys(visible, shown), [visible, shown])
  const targetSelected = useMemo(() => targetKeys.filter((k) => selected.has(k)).length, [targetKeys, selected])
  const hereSelected = useMemo(() => clearableKeys.filter((k) => selected.has(k)).length, [clearableKeys, selected])
  // --- settings for the "Parameters used" box --------------------------------
  const viewParams = useMemo<ParamItem[]>(
    () => [
      { label: 'Category tab', value: `${activeTabInfo.label} (${activeTabInfo.count})` },
      { label: 'Search', value: deferredQuery.trim() ? `"${deferredQuery.trim()}"` : 'none' },
      { label: 'Sorted by', value: `${SORT_LABELS[sort.key]}, ${sort.dir === 'asc' ? 'ascending' : 'descending'}` },
      { label: 'Rows shown', value: `${visible.length.toLocaleString()} of ${rows.length.toLocaleString()} entities` },
      {
        label: 'Grouping',
        value: 'spellings of the same entity share a row; matches with several candidate entities are grouped and flagged as ambiguous',
      },
      { label: 'Ambiguous candidates in Select all', value: includeAmbiguous ? 'included' : 'not included' },
      { label: 'Selected', value: `${hereSelected.toLocaleString()} here · ${selected.size.toLocaleString()} in all documents` },
    ],
    [activeTabInfo, deferredQuery, sort, visible.length, rows.length, includeAmbiguous, hereSelected, selected.size],
  )
  const paramsKey = JSON.stringify(viewParams)
  useEffect(() => {
    onViewParams?.(viewParams)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- re-sent only when the settings change
  }, [paramsKey, onViewParams])
  const headerState: 'all' | 'some' | 'none' =
    targetKeys.length > 0 && targetSelected === targetKeys.length ? 'all' : targetSelected > 0 ? 'some' : 'none'
  const geneCount = useMemo(() => [...selected].filter((k) => isGene(parseRefKey(k))).length, [selected])

  const headerBox = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (headerBox.current) headerBox.current.indeterminate = headerState === 'some'
  }, [headerState])

  // --- stable row callbacks -------------------------------------------------
  const latest = useLatest({ onSelect, onFocusMention, cursors })
  const toggleKey = useCallback((key: RefKey, on: boolean) => latest.current.onSelect([key], on), [latest])
  const toggleExpanded = useCallback((id: string) => {
    setExpanded((prev) => {
      const next = new Set(prev)
      if (!next.delete(id)) next.add(id)
      return next
    })
  }, [])
  const focusNext = useCallback(
    (row: EntityRow) => {
      const { mentions } = row.group
      if (!mentions.length) return
      const prev = latest.current.cursors.get(row.group.id)
      const index = prev === undefined || prev >= mentions.length ? 0 : (prev + 1) % mentions.length
      setCursors((c) => new Map(c).set(row.group.id, index))
      latest.current.onFocusMention(mentions[index])
    },
    [latest],
  )

  const onSort = (key: SortKey) =>
    setSort((s) => (s.key === key ? { key, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: NUMERIC.has(key) ? 'desc' : 'asc' }))

  const scopeName = showDocs ? 'all documents' : scopeDoc ? targetName(scopeDoc.info, sheet) : 'document'

  const saveFile = (name: string, type: string, data: string) => {
    const url = URL.createObjectURL(new Blob([data], { type }))
    const a = document.createElement('a')
    a.href = url
    a.download = name
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 0)
  }
  const downloadCsv = () =>
    saveFile(csvFileName(scopeName, activeTab), 'text/csv;charset=utf-8', '\ufeff' + rowsToCsv(visible, { includeDocuments: showDocs, proteinInfo, shown }))
  const genes = useMemo(() => geneRows(rows, selected, proteinInfo), [rows, selected, proteinInfo])
  const downloadAnnotations = (format: AnnotationFormat) => {
    const targets = showDocs ? docs : docs.filter((d) => d.info.id === scopeDocId)
    const flat = targets.map((d, i) => flattenDocument(d, i, proteinInfo)).filter((d): d is NonNullable<typeof d> => d !== null)
    if (flat.length === 0) return
    const base = csvFileName(showDocs ? 'all documents' : (scopeDoc?.info.name ?? 'document'), 'all').replace(/_all\.csv$/, '_annotations')
    const f = annotationFile(flat, format, base)
    const blob = new Blob([f.data], { type: f.type })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = f.name
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 0)
  }
  const downloadGenes = (format: GeneFormat) => {
    const base = csvFileName(scopeName, 'all').replace(/_all\.csv$/, '')
    const f = geneFile(genes.rows, format, base)
    saveFile(f.name, `${f.type};charset=utf-8`, f.data)
  }
  // Ids in other databases and orthologs, mapped by g:Profiler (one organism at a time).
  const mappable = useMemo(() => mainTaxid(genes.rows), [genes.rows])
  const [orthologChoice, setOrthologTaxid] = useState(10090)
  const orthologTaxid = orthologChoice === mappable.taxid ? (mappable.taxid === 9606 ? 10090 : 9606) : orthologChoice
  const [mapState, setMapState] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null })
  const downloadMapped = async (format: MappedGeneFormat) => {
    if (mappable.taxid === null || mappable.rows.length === 0) return
    const ortholog = format === 'orthologs' ? orthologTaxid : undefined
    setMapState({ busy: true, error: null })
    try {
      const res = await mapGenes(mappable.taxid, mappable.rows.map((r) => r.id), ortholog)
      const base = csvFileName(scopeName, 'all').replace(/_all\.csv$/, '')
      const name = ORTHOLOG_ORGANISMS.find((o) => o.taxid === ortholog)?.name ?? ''
      const f = mappedGeneFile(mappable.rows, res.genes, format, base, name)
      saveFile(f.name, `${f.type};charset=utf-8`, f.data)
      setMapState({ busy: false, error: null })
    } catch (e) {
      setMapState({ busy: false, error: e instanceof Error ? e.message : 'The genes could not be mapped.' })
    }
  }

  // --- tab bar keyboard navigation (WAI-ARIA tabs, automatic activation) ------
  const idBase = useId()
  const tabId = (t: TabId) => `${idBase}tab-${tabSlug(t)}`
  const panelId = `${idBase}panel`
  const tabList = useRef<HTMLDivElement>(null)
  const onTabKeyDown = (e: KeyboardEvent<HTMLButtonElement>, index: number) => {
    let next: number
    switch (e.key) {
      case 'ArrowRight':
        next = (index + 1) % tabs.length
        break
      case 'ArrowLeft':
        next = (index - 1 + tabs.length) % tabs.length
        break
      case 'Home':
        next = 0
        break
      case 'End':
        next = tabs.length - 1
        break
      default:
        return
    }
    e.preventDefault()
    selectTab(tabs[next].id)
    tabList.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus()
  }

  // --- empty states ---------------------------------------------------------
  const scopedDocs = showDocs ? docs : docs.filter((d) => d.info.id === scopeDocId)
  const anyAnnotated = scopedDocs.some((d) => d.annotation && d.pageTexts)
  if (!anyAnnotated) {
    return (
      <div className="et-empty" role="status">
        <p>No annotated document yet.</p>
        <p className="et-muted">Annotate a document and the genes, chemicals, diseases and other entities it mentions will be listed here.</p>
      </div>
    )
  }
  if (rows.length === 0) {
    return (
      <div className="et-empty" role="status">
        <p>No entities were found {showDocs ? 'in the annotated documents' : sheet ? 'in this sheet' : 'in this document'}.</p>
        <p className="et-muted">Try other entity categories or another organism in the annotation options.</p>
      </div>
    )
  }

  const shownRows = visible.slice(0, limit)
  const colCount = showDocs ? 7 : 6
  const tabLabel = activeTab === 'all' ? 'all categories' : activeTab
  const otherSelected = selected.size - hereSelected

  return (
    <div className="et">
      <div className="et-tabs" role="tablist" aria-label="Entity categories" ref={tabList}>
        {tabs.map((t, i) => {
          const active = t.id === activeTab
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              id={tabId(t.id)}
              className="et-tab"
              aria-selected={active}
              aria-controls={panelId}
              tabIndex={active ? 0 : -1}
              onClick={() => selectTab(t.id)}
              onKeyDown={(e) => onTabKeyDown(e, i)}
            >
              {t.color && <span className="et-swatch" style={{ background: t.color }} aria-hidden="true" />}
              {t.label} <span className="et-tab-count">({t.count})</span>
            </button>
          )
        })}
      </div>

      <div className="et-panel" role="tabpanel" id={panelId} aria-labelledby={tabId(activeTab)}>
        <div className="et-toolbar">
          <input
            type="search"
            className="et-search"
            placeholder="Search names, identifiers, matched text…"
            aria-label="Search entities"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <button
            type="button"
            onClick={() => targetKeys.length && onSelect(targetKeys, true)}
            disabled={targetKeys.length === 0}
            title="Select the entities shown in this tab"
          >
            Select all
          </button>
          <button
            type="button"
            onClick={() => clearableKeys.length && onSelect(clearableKeys, false)}
            disabled={hereSelected === 0}
            title="Deselect the entities shown in this tab; selections elsewhere are kept"
          >
            Select none
          </button>
          <button
            type="button"
            className="et-clear-all"
            onClick={() => selected.size && onSelect([...selected], false)}
            disabled={selected.size === 0}
            title="Deselect everything, in every tab, sheet and document"
          >
            Clear whole selection
          </button>
          <label className="et-check-label">
            <input type="checkbox" checked={includeAmbiguous} onChange={(e) => setIncludeAmbiguous(e.target.checked)} />
            Include ambiguous candidates in Select all
          </label>
          <button
            type="button"
            className="et-csv"
            onClick={downloadCsv}
            disabled={visible.length === 0}
            title={`Download the rows shown in this tab (${tabLabel}) as CSV`}
          >
            Download CSV
          </button>
          <details className="et-genes">
            <summary title="Gene lists for other tools: the selected genes, or all unambiguous genes when none is selected">
              Download genes
            </summary>
            <div className="et-genes-menu" role="menu">
              <p className="et-muted">
                {genes.rows.length.toLocaleString()} {genes.onlySelected ? 'selected' : 'unambiguous'}{' '}
                {genes.rows.length === 1 ? 'gene' : 'genes'} of {showDocs ? 'all documents' : 'this document'}
              </p>
              <button type="button" role="menuitem" disabled={genes.rows.length === 0} onClick={() => downloadGenes('symbols')}>
                Gene symbols <span className="et-muted">(.txt, one per line)</span>
              </button>
              <button type="button" role="menuitem" disabled={genes.rows.length === 0} onClick={() => downloadGenes('ensembl')}>
                Ensembl protein ids <span className="et-muted">(.txt, as tagged)</span>
              </button>
              <button type="button" role="menuitem" disabled={genes.rows.length === 0} onClick={() => downloadGenes('table')}>
                Table <span className="et-muted">(.tsv: symbol, Ensembl id, description, mentions, documents)</span>
              </button>
              <p className="et-muted et-genes-head">
                Other identifiers, mapped with{' '}
                <a href="https://biit.cs.ut.ee/gprofiler/convert" target="_blank" rel="noopener noreferrer">
                  g:Profiler
                </a>
                {mappable.others > 0 && ` (${mappable.rows.length} genes of the main organism; ${mappable.others} of other organisms left out)`}
              </p>
              {(['entrez', 'uniprot', 'hgnc'] as const).map((f) => (
                <button key={f} type="button" role="menuitem" disabled={mappable.rows.length === 0 || mapState.busy} onClick={() => void downloadMapped(f)}>
                  {f === 'entrez' ? 'Entrez Gene ids' : f === 'uniprot' ? 'UniProt accessions' : 'HGNC ids'}{' '}
                  <span className="et-muted">(.txt{f === 'uniprot' ? ', Swiss-Prot' : f === 'hgnc' ? ', human genes' : ''})</span>
                </button>
              ))}
              <button type="button" role="menuitem" disabled={mappable.rows.length === 0 || mapState.busy} onClick={() => void downloadMapped('mapped')}>
                Table with all ids <span className="et-muted">(.tsv: symbol, Ensembl, Entrez, UniProt, HGNC, …)</span>
              </button>
              <div className="et-genes-orth">
                <button type="button" role="menuitem" disabled={mappable.rows.length === 0 || mapState.busy} onClick={() => void downloadMapped('orthologs')}>
                  Orthologs in
                </button>
                <select
                  aria-label="Organism for the orthologs"
                  value={orthologTaxid}
                  onChange={(e) => setOrthologTaxid(Number(e.target.value))}
                >
                  {ORTHOLOG_ORGANISMS.filter((o) => o.taxid !== mappable.taxid && !(o.taxid === 559292 && mappable.taxid === 4932)).map((o) => (
                    <option key={o.taxid} value={o.taxid}>
                      {o.name}
                    </option>
                  ))}
                </select>
                <span className="et-muted">(.tsv, gene for gene)</span>
              </div>
              {mapState.busy && <ProgressBar value={null} label="Mapping the genes with g:Profiler" detail="Mapping with g:Profiler…" />}
              {mapState.error && <p className="notice notice-error">{mapState.error}</p>}
            </div>
          </details>
          <details className="et-genes">
            <summary title="All annotations (every match with its type and identifiers) in text-mining formats, for NLP pipelines and training data">
              Download annotations
            </summary>
            <div className="et-genes-menu" role="menu">
              <p className="et-muted">
                Every match of {showDocs ? 'all documents' : 'this document (all its sheets)'}, with its type and database identifiers
              </p>
              <button type="button" role="menuitem" onClick={() => downloadAnnotations('bioc-xml')}>
                BioC XML <span className="et-muted">(one passage per page)</span>
              </button>
              <button type="button" role="menuitem" onClick={() => downloadAnnotations('bioc-json')}>
                BioC JSON
              </button>
              <button type="button" role="menuitem" onClick={() => downloadAnnotations('pubtator')}>
                PubTator <span className="et-muted">(title + text, tab-separated annotations)</span>
              </button>
              <button type="button" role="menuitem" onClick={() => downloadAnnotations('brat')}>
                BRAT standoff <span className="et-muted">(.zip: .txt + .ann per document, annotation.conf)</span>
              </button>
            </div>
          </details>
        </div>

        <p className="et-status" aria-live="polite">
          <span title="Entities selected among the rows shown in this tab">
            <strong>{hereSelected}</strong> selected here
          </span>
          {' · '}
          <span
            title={
              otherSelected > 0
                ? `${otherSelected} of them are not shown here (other tabs, sheets or documents, or hidden by the search)`
                : undefined
            }
          >
            <strong>{selected.size}</strong> selected in total ({geneCount} {geneCount === 1 ? 'gene' : 'genes'})
          </span>
          <span className="et-muted">
            {' · '}
            {visible.length === activeTabInfo.count
              ? `${activeTabInfo.count} ${activeTabInfo.count === 1 ? 'entity' : 'entities'}`
              : `${visible.length} of ${activeTabInfo.count} entities shown`}
          </span>
        </p>

        <div className="et-scroll">
          <table className="et-table">
            <caption className="et-sr-only">
              Entities ({tabLabel}) found in {showDocs ? 'all documents' : scopeName}. Column headers sort the table.
            </caption>
            <thead>
              <tr>
                <th scope="col" className="et-col-check">
                  <input
                    ref={headerBox}
                    type="checkbox"
                    aria-label={headerState === 'all' ? 'Deselect all shown entities' : 'Select all shown entities'}
                    checked={headerState === 'all'}
                    disabled={targetKeys.length === 0}
                    onChange={() => onSelect(targetKeys, headerState !== 'all')}
                  />
                </th>
                <SortHeader k="name" label="Name" sort={sort} onSort={onSort} />
                <SortHeader k="category" label="Category" sort={sort} onSort={onSort} />
                <SortHeader k="identifier" label="Identifier" sort={sort} onSort={onSort} />
                <SortHeader k="matched" label="Matched text" sort={sort} onSort={onSort} />
                <SortHeader k="mentions" label="Mentions" sort={sort} onSort={onSort} numeric />
                {showDocs && <SortHeader k="documents" label="Documents" sort={sort} onSort={onSort} numeric />}
              </tr>
            </thead>
            <tbody>
              {shownRows.length === 0 && (
                <tr>
                  <td colSpan={colCount} className="et-no-match">
                    No entities in this tab match the search.{' '}
                    <button type="button" className="et-link-button" onClick={() => setQuery('')}>
                      Clear search
                    </button>
                  </td>
                </tr>
              )}
              {shownRows.map((row) =>
                row.group.ambiguous ? (
                  <AmbiguousRows
                    key={row.group.id}
                    row={row}
                    shown={shown}
                    selectedKeys={selectedSignature(row, selected)}
                    expanded={expanded.has(row.group.id)}
                    cursor={cursors.get(row.group.id)}
                    showDocs={showDocs}
                    proteinInfo={proteinInfo}
                    onToggleKey={toggleKey}
                    onToggleExpanded={toggleExpanded}
                    onFocusNext={focusNext}
                  />
                ) : (
                  <EntityRowView
                    key={row.group.id}
                    row={row}
                    checked={selected.has(row.group.id)}
                    cursor={cursors.get(row.group.id)}
                    showDocs={showDocs}
                    proteinInfo={proteinInfo}
                    onToggleKey={toggleKey}
                    onFocusNext={focusNext}
                  />
                ),
              )}
            </tbody>
          </table>
        </div>
        {visible.length > limit && (
          <div className="et-more">
            <button type="button" onClick={() => setLimit((l) => l + PAGE_SIZE * 4)}>
              Show {Math.min(PAGE_SIZE * 4, visible.length - limit)} more
            </button>
            <span className="et-muted">
              {limit} of {visible.length} rows shown
            </span>
          </div>
        )}
      </div>
    </div>
  )
}

/** Selected candidate keys of an ambiguous row as one string, so the memoised row re-renders only when they change. */
function selectedSignature(row: EntityRow, selected: ReadonlySet<RefKey>): string {
  return row.group.candidates
    .map(refKey)
    .filter((k) => selected.has(k))
    .join('|')
}

// ---------------------------------------------------------------------------
// Pieces
// ---------------------------------------------------------------------------

function SortHeader({
  k,
  label,
  sort,
  onSort,
  numeric,
}: {
  k: SortKey
  label: string
  sort: SortState
  onSort: (k: SortKey) => void
  numeric?: boolean
}) {
  const active = sort.key === k
  return (
    <th scope="col" aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'} className={numeric ? 'et-num' : undefined}>
      <button type="button" className="et-sort" onClick={() => onSort(k)}>
        {label}
        {active && (
          <span className="et-sort-icon" aria-hidden="true">
            {sort.dir === 'asc' ? '▲' : '▼'}
          </span>
        )}
      </button>
    </th>
  )
}

function CategoryCell({ refs }: { refs: EntityRef[] }) {
  const cats = [...new Set(refs.map((r) => categoryOf(r)!.key))].map((k) => CATEGORY_BY_KEY[k])
  return (
    <>
      {cats.map((c) => (
        <span key={c.key} className="et-category et-tag" style={{ background: c.color }}>
          {c.label}
        </span>
      ))}
    </>
  )
}

function IdentifierCell({ entity, protein }: { entity: EntityRef; protein?: ProteinInfo }) {
  const source = sourceLink(entity, protein)
  const others = linksFor(entity, protein).filter((l) => l.url !== source?.url)
  return (
    <>
      {source ? (
        <a
          className="et-id et-id-link"
          href={source.url}
          target="_blank"
          rel="noopener noreferrer"
          title={`Open ${displayId(entity)} in ${source.label}`}
        >
          <code>{displayId(entity)}</code>
        </a>
      ) : (
        <code className="et-id">{displayId(entity)}</code>
      )}
      <span className="et-links">
        {others.map((l) => (
          <a key={l.label} href={l.url} target="_blank" rel="noopener noreferrer" title={`Open ${displayId(entity)} in ${l.label}`}>
            {l.label}
          </a>
        ))}
      </span>
    </>
  )
}

function SurfacesCell({ row }: { row: EntityRow }) {
  const { surfaces } = row.group
  return (
    <span title={surfaces.length > MAX_SURFACES ? formatSurfaces(row) : undefined}>
      {surfaces.slice(0, MAX_SURFACES).map((s, i) => (
        <span key={s.text} className="et-surface">
          {i > 0 && ', '}
          {s.text}
          <span className="et-times"> ×{s.count}</span>
        </span>
      ))}
      {surfaces.length > MAX_SURFACES && <span className="et-muted">, +{surfaces.length - MAX_SURFACES} more</span>}
    </span>
  )
}

function MentionsCell({ row, cursor, onFocusNext }: { row: EntityRow; cursor?: number; onFocusNext: (row: EntityRow) => void }) {
  const n = row.mentionCount
  const label = cursor === undefined ? `${n}` : `${cursor + 1} / ${n}`
  return (
    <button
      type="button"
      className="et-mentions"
      onClick={() => onFocusNext(row)}
      title={n === 1 ? 'Show the mention in the document' : 'Show the next mention in the document'}
      aria-label={`${n} ${n === 1 ? 'mention' : 'mentions'}${cursor === undefined ? '' : `, showing ${cursor + 1}`}. Show ${n === 1 ? 'it' : 'the next one'} in the document`}
    >
      {label}
    </button>
  )
}

function DocumentsCell({ row }: { row: EntityRow }) {
  return (
    <ul className="et-docs">
      {row.docCounts.map((d) => (
        <li key={d.section ? `${d.docId}|${d.section.firstPage}` : d.docId}>
          {d.name} <span className="et-times">({d.count})</span>
        </li>
      ))}
    </ul>
  )
}

/** Row clicks toggle selection (as in Flame), except on links, buttons, inputs and labels inside the row. */
function isInteractive(target: EventTarget): boolean {
  return target instanceof Element && target.closest('a, button, input, label, select, textarea') !== null
}

interface RowCallbacks {
  showDocs: boolean
  proteinInfo: Record<string, ProteinInfo>
  onToggleKey: (key: RefKey, on: boolean) => void
  onFocusNext: (row: EntityRow) => void
}

const EntityRowView = memo(function EntityRowView({
  row,
  checked,
  cursor,
  showDocs,
  proteinInfo,
  onToggleKey,
  onFocusNext,
}: RowCallbacks & { row: EntityRow; checked: boolean; cursor?: number }) {
  const entity = row.group.candidates[0]
  const protein = isGene(entity) ? proteinInfo[entity.id] : undefined
  return (
    <tr
      className={`et-row${checked ? ' et-selected' : ''}`}
      onClick={(e) => !isInteractive(e.target) && onToggleKey(row.group.id, !checked)}
    >
      <td className="et-col-check">
        <input
          type="checkbox"
          checked={checked}
          onChange={(e) => onToggleKey(row.group.id, e.target.checked)}
          aria-label={`Select ${row.name}`}
        />
      </td>
      <td className="et-name" title={protein?.annotation || undefined}>
        {row.name}
      </td>
      <td>
        <CategoryCell refs={row.group.candidates} />
      </td>
      <td>
        <IdentifierCell entity={entity} protein={protein} />
      </td>
      <td>
        <SurfacesCell row={row} />
      </td>
      <td className="et-num">
        <MentionsCell row={row} cursor={cursor} onFocusNext={onFocusNext} />
      </td>
      {showDocs && (
        <td>
          <DocumentsCell row={row} />
        </td>
      )}
    </tr>
  )
})

const AmbiguousRows = memo(function AmbiguousRows({
  row,
  shown,
  selectedKeys,
  expanded,
  cursor,
  showDocs,
  proteinInfo,
  onToggleKey,
  onToggleExpanded,
  onFocusNext,
}: RowCallbacks & {
  row: EntityRow
  /** Shown categories: sub-rows list only candidates in these. */
  shown: ReadonlySet<CategoryKey>
  /** Selected candidate keys joined by '|'. */
  selectedKeys: string
  expanded: boolean
  cursor?: number
  onToggleExpanded: (id: string) => void
}) {
  const selectedSet = new Set(selectedKeys ? selectedKeys.split('|') : [])
  const candidates = shownCandidates(row, shown)
  const n = row.group.candidates.length
  const subId = `et-sub-${row.group.id.replace(/[^\w-]/g, '_')}`
  const toggle = () => onToggleExpanded(row.group.id)
  return (
    <>
      <tr
        className={`et-row et-ambiguous${selectedSet.size ? ' et-selected' : ''}`}
        onClick={(e) => !isInteractive(e.target) && toggle()}
      >
        <td className="et-col-check">
          <button
            type="button"
            className="et-expand"
            aria-expanded={expanded}
            aria-controls={expanded ? candidates.map((c) => `${subId}-${refKey(c)}`).join(' ') : undefined}
            aria-label={`${expanded ? 'Hide' : 'Show'} the ${n} candidates of ${row.name}`}
            onClick={toggle}
          >
            {expanded ? '▾' : '▸'}
          </button>
        </td>
        <td className="et-name">
          {row.name}{' '}
          <button type="button" className="et-badge" onClick={toggle} title="This text matches several entities; expand to choose">
            Ambiguous · {n}
          </button>
          {selectedSet.size > 0 && <span className="et-note">{selectedSet.size} selected</span>}
          {row.alsoUnambiguous.size > 0 && (
            <span className="et-note et-note-also">
              {row.alsoUnambiguous.size === 1 ? 'one candidate' : `${row.alsoUnambiguous.size} candidates`} also found unambiguously
            </span>
          )}
        </td>
        <td>
          <CategoryCell refs={row.group.candidates} />
        </td>
        <td className="et-muted">{n} candidates</td>
        <td>
          <SurfacesCell row={row} />
        </td>
        <td className="et-num">
          <MentionsCell row={row} cursor={cursor} onFocusNext={onFocusNext} />
        </td>
        {showDocs && (
          <td>
            <DocumentsCell row={row} />
          </td>
        )}
      </tr>
      {expanded &&
        candidates.map((c) => {
          const key = refKey(c)
          const protein = isGene(c) ? proteinInfo[c.id] : undefined
          const name = candidateName(c, proteinInfo)
          return (
            <tr
              key={key}
              id={`${subId}-${key}`}
              className={`et-row et-candidate${selectedSet.has(key) ? ' et-selected' : ''}`}
              onClick={(e) => !isInteractive(e.target) && onToggleKey(key, !selectedSet.has(key))}
            >
              <td className="et-col-check">
                <input
                  type="checkbox"
                  checked={selectedSet.has(key)}
                  onChange={(e) => onToggleKey(key, e.target.checked)}
                  aria-label={`Select candidate ${name ?? displayId(c)} for ${row.name}`}
                />
              </td>
              <td className="et-name" title={protein?.annotation || undefined}>
                <span className="et-candidate-name">{name ?? <span className="et-muted">{row.name}</span>}</span>
                {protein?.annotation && <span className="et-annotation">{protein.annotation}</span>}
              </td>
              <td>
                <CategoryCell refs={[c]} />
              </td>
              <td>
                <IdentifierCell entity={c} protein={protein} />
              </td>
              <td colSpan={showDocs ? 3 : 2}>
                {row.alsoUnambiguous.has(key) && <span className="et-note et-note-also">also found unambiguously</span>}
              </td>
            </tr>
          )
        })}
      {expanded && candidates.length < n && (
        <tr className="et-candidate et-candidate-more">
          <td className="et-col-check" />
          <td colSpan={showDocs ? 6 : 5} className="et-muted">
            {n - candidates.length === 1 ? '1 more candidate is' : `${n - candidates.length} more candidates are`} in other
            categories; the All sources tab lists every candidate.
          </td>
        </tr>
      )}
    </>
  )
})
