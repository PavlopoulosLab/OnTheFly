// "How similar are the documents?" Heatmaps of pairwise document (or worksheet) similarity, computed from the
// terms of the categories the user ticks, or from the selected entities only. Recomputed on every change.
// Click a cell to list the terms the two documents share and select them.
import { useEffect, useMemo, useState } from 'react'
import { CATEGORIES } from '../categories'
import type { ParamItem } from '../params/runParams'
import type { EntityRow } from '../tables/rows'
import { rowInTab, type CategoryGroup } from '../tables/tabs'
import { refKey, type LoadedDocument, type RefKey } from '../types'
import { ChartCard, formatSimilarity, SimilarityHeatmap, SimilarityLegend, type TooltipState } from './charts'
import { buildUnits, clusterOrder, reorder, sharedTerms, similarityMatrix, type SimilarityMatrix, type SimilarityMetric } from './similarity'
import { rowKey, statsCsv } from './stats'

const METRIC_LABEL: Record<SimilarityMetric, string> = { jaccard: 'Jaccard', cosine: 'Cosine' }
const MAX_UNITS = 60

interface Props {
  rows: EntityRow[]
  docs: LoadedDocument[]
  selected: ReadonlySet<RefKey>
  onSelect: (keys: RefKey[], on: boolean) => void
  setTip: (t: TooltipState | null) => void
  /** File-name-safe scope name for downloads. */
  fileScope: string
  /** Receives the heatmap settings for the "Parameters used" box. */
  onParams?: (items: ParamItem[]) => void
}

interface Panel {
  /** Category group of the heatmap (small multiples), or null for the combined one. */
  group: CategoryGroup | null
  /** Unit keys of the clicked cell (kept by key, so re-ordering does not change the pair). */
  a: string
  b: string
}

export default function DocumentSimilarity({ rows, docs, selected, onSelect, setTip, fileScope, onParams }: Props) {
  const presentGroups = useMemo(
    () => [...new Set(CATEGORIES.map((c) => c.group))].filter((g) => rows.some((r) => rowInTab(r, g))),
    [rows],
  )
  const [unchecked, setUnchecked] = useState<ReadonlySet<CategoryGroup>>(new Set())
  const groups = presentGroups.filter((g) => !unchecked.has(g))
  const [onlySelected, setOnlySelected] = useState(false)
  const [metric, setMetric] = useState<SimilarityMetric>('jaccard')
  const [perCategory, setPerCategory] = useState(false)
  const [clustered, setClustered] = useState(true)
  const hasSheets = docs.some((d) => (d.info.sections?.length ?? 0) > 1)
  const [splitSheets, setSplitSheets] = useState(true)
  const [panel, setPanel] = useState<Panel | null>(null)

  const order = useMemo(() => docs.map((d) => d.info.id), [docs])
  const docNames = useMemo(() => new Map(docs.map((d) => [d.info.id, d.info.name])), [docs])
  const rowById = useMemo(() => new Map(rows.map((r) => [r.group.id, r])), [rows])

  /** Rows used for a heatmap: the chosen categories (or one group), optionally only selected entities. */
  const rowsFor = (gs: CategoryGroup[]) =>
    rows.filter(
      (r) =>
        gs.some((g) => rowInTab(r, g)) &&
        (!onlySelected || (rowKey(r) !== null ? selected.has(rowKey(r)!) : r.group.candidates.some((c) => selected.has(refKey(c))))),
    )

  const build = (gs: CategoryGroup[]): SimilarityMatrix | null => {
    const units = buildUnits(rowsFor(gs), order, hasSheets && splitSheets, docNames).slice(0, MAX_UNITS)
    if (units.length < 2) return null
    const m = similarityMatrix(units, metric)
    return clustered ? reorder(m, clusterOrder(m.values)) : m
  }

  // Cheap (at most 60 documents/sheets): recomputed on every change of categories, selection or options.
  const heatmaps: { group: CategoryGroup | null; matrix: SimilarityMatrix | null }[] =
    groups.length === 0
      ? []
      : perCategory
        ? groups.map((g) => ({ group: g, matrix: build([g]) }))
        : [{ group: null, matrix: build(groups) }]

  // One colour scale for all heatmaps shown, so small multiples can be compared: 0 → largest off-diagonal value.
  let scaleMax = 0
  for (const { matrix } of heatmaps)
    if (matrix) matrix.values.forEach((row, i) => row.forEach((v, j) => i !== j && (scaleMax = Math.max(scaleMax, v))))

  // Units in scope (any category): decides whether similarity can be shown at all.
  const allUnits = useMemo(() => buildUnits(rows, order, hasSheets && splitSheets, docNames), [rows, order, hasSheets, splitSheets, docNames])
  const truncated = allUnits.length > MAX_UNITS

  const paramsKey = JSON.stringify([allUnits.length >= 2, groups, onlySelected, metric, perCategory, clustered, hasSheets && splitSheets, hasSheets])
  useEffect(() => {
    const items: ParamItem[] = [
      {
        label: 'Similarity',
        value: metric === 'jaccard' ? 'Jaccard (shared distinct terms / all distinct terms)' : 'Cosine (term mention counts)',
      },
      { label: 'Similarity terms', value: `${groups.length ? groups.join(', ') : 'none'}${onlySelected ? ' · selected entities only' : ''}` },
      { label: 'Similarity heatmaps', value: perCategory ? 'one per category' : 'one for the ticked categories' },
      { label: 'Heatmap order', value: clustered ? 'clustered (average linkage)' : 'tab order' },
    ]
    if (hasSheets) items.push({ label: 'Worksheets', value: splitSheets ? 'each sheet separately' : 'whole workbook' })
    onParams?.(allUnits.length >= 2 ? items : [])
    // eslint-disable-next-line react-hooks/exhaustive-deps -- re-sent only when the settings change
  }, [paramsKey, onParams])

  const toggleGroup = (g: CategoryGroup) => {
    setPanel(null)
    setUnchecked((prev) => {
      const next = new Set(prev)
      if (!next.delete(g)) next.add(g)
      return next
    })
  }

  const controls = (
    <div className="sim-controls">
      <fieldset className="sim-cats">
        <legend>Term categories</legend>
        {presentGroups.map((g) => {
          const color = CATEGORIES.find((c) => c.group === g)!.color
          return (
            <label key={g} className="sim-cat">
              <input type="checkbox" checked={!unchecked.has(g)} onChange={() => toggleGroup(g)} />
              <span className="et-swatch" style={{ background: color }} aria-hidden="true" />
              {g}
            </label>
          )
        })}
        <label className="sim-cat sim-only-selected">
          <input
            type="checkbox"
            checked={onlySelected}
            onChange={(e) => {
              setPanel(null)
              setOnlySelected(e.target.checked)
            }}
          />
          Only the selected entities ({selected.size})
        </label>
      </fieldset>
      <div className="sim-options">
        <label className="st-control">
          Measure{' '}
          <select value={metric} onChange={(e) => setMetric(e.target.value as SimilarityMetric)}>
            <option value="jaccard">Jaccard (shared terms)</option>
            <option value="cosine">Cosine (weighted by mentions)</option>
          </select>
        </label>
        <label className="st-control">
          Show{' '}
          <select
            value={perCategory ? 'each' : 'one'}
            onChange={(e) => {
              setPanel(null)
              setPerCategory(e.target.value === 'each')
            }}
          >
            <option value="one">one heatmap for the ticked categories</option>
            <option value="each">one heatmap per category</option>
          </select>
        </label>
        <label className="st-control">
          Order{' '}
          <select value={clustered ? 'cluster' : 'open'} onChange={(e) => setClustered(e.target.value === 'cluster')}>
            <option value="cluster">similar documents together (clustered)</option>
            <option value="open">as opened</option>
          </select>
        </label>
        {hasSheets && (
          <label className="st-control">
            Compare{' '}
            <select
              value={splitSheets ? 'sheets' : 'files'}
              onChange={(e) => {
                setPanel(null)
                setSplitSheets(e.target.value === 'sheets')
              }}
            >
              <option value="sheets">documents and each worksheet</option>
              <option value="files">whole files</option>
            </select>
          </label>
        )}
      </div>
    </div>
  )

  if (allUnits.length < 2) {
    return (
      <section className="st-card">
        <h3>Document similarity</h3>
        <p className="st-sub">
          Similarity needs two or more documents or worksheets with entities: open more documents and choose{' '}
          <em>All documents</em> above (or show a whole workbook to compare its sheets).
        </p>
      </section>
    )
  }

  const subtitle = (
    <>
      {METRIC_LABEL[metric]} similarity of every pair of documents
      {hasSheets && splitSheets ? '/worksheets' : ''}, from{' '}
      {onlySelected ? 'the selected entities' : groups.length === presentGroups.length ? 'all term categories' : groups.join(', ')}.
      {metric === 'jaccard' ? ' 1 = the same terms, 0 = no term in common.' : ' 1 = the same terms in the same proportions.'}{' '}
      Click a cell to see the shared terms.
      {truncated && ` Only the first ${MAX_UNITS} documents/sheets are shown.`}
    </>
  )

  const tooltip = (m: SimilarityMatrix) => (i: number, j: number) => (
    <>
      <strong>{m.units[i].name}</strong>
      <div>× {m.units[j].name}</div>
      <div>
        {METRIC_LABEL[metric]}: {m.values[i][j] > 0 ? m.values[i][j].toFixed(3) : '0 (no term in common)'}
      </div>
      <div className="st-tip-muted">
        {m.shared[i][j]} shared {m.shared[i][j] === 1 ? 'term' : 'terms'} · {m.units[i].terms.size} and {m.units[j].terms.size} distinct terms
      </div>
      <div className="st-tip-hint">Click to list the shared terms</div>
    </>
  )

  const csv = () => {
    const lines: (string | number)[][] = []
    for (const { group, matrix } of heatmaps) {
      if (!matrix) continue
      for (let i = 0; i < matrix.units.length; i++)
        for (let j = i + 1; j < matrix.units.length; j++)
          lines.push([group ?? groups.join(' + '), matrix.units[i].name, matrix.units[j].name, matrix.values[i][j].toFixed(4), matrix.shared[i][j]])
    }
    return statsCsv(['Categories', 'Document A', 'Document B', `${METRIC_LABEL[metric]} similarity`, 'Shared terms'], lines)
  }

  const table = (
    <table className="st-table">
      <thead>
        <tr>
          {perCategory && <th scope="col">Category</th>}
          <th scope="col">Document A</th>
          <th scope="col">Document B</th>
          <th scope="col">{METRIC_LABEL[metric]}</th>
          <th scope="col">Shared terms</th>
        </tr>
      </thead>
      <tbody>
        {heatmaps.flatMap(({ group, matrix }) =>
          matrix
            ? matrix.units.flatMap((a, i) =>
                matrix.units.slice(i + 1).map((b, k) => (
                  <tr key={`${group}-${a.key}-${b.key}`}>
                    {perCategory && <td>{group}</td>}
                    <td>{a.name}</td>
                    <td>{b.name}</td>
                    <td>{matrix.values[i][i + 1 + k].toFixed(3)}</td>
                    <td>{matrix.shared[i][i + 1 + k]}</td>
                  </tr>
                )),
              )
            : [],
        )}
      </tbody>
    </table>
  )

  // Shared-terms panel for the clicked cell.
  const panelMatrix = panel ? heatmaps.find((h) => h.group === panel.group)?.matrix ?? null : null
  const pi = panel && panelMatrix ? panelMatrix.units.findIndex((u) => u.key === panel.a) : -1
  const pj = panel && panelMatrix ? panelMatrix.units.findIndex((u) => u.key === panel.b) : -1
  const panelOpen = !!panel && !!panelMatrix && pi >= 0 && pj >= 0
  const panelRows =
    panelOpen
      ? sharedTerms(panelMatrix!.units[pi], panelMatrix!.units[pj])
          .map((id) => rowById.get(id))
          .filter((r): r is EntityRow => !!r)
      : []
  const selectable = panelRows.map(rowKey).filter((k): k is RefKey => k !== null)
  const allSelected = selectable.length > 0 && selectable.every((k) => selected.has(k))

  return (
    <ChartCard
      title="Document similarity"
      subtitle={subtitle}
      fileBase={`onthefly_${fileScope}_document_similarity_${metric}`}
      csv={csv}
      table={table}
    >
      {controls}
      {groups.length === 0 ? (
        <p className="st-sub">Tick at least one term category.</p>
      ) : (
        <>
          <SimilarityLegend max={scaleMax} />
          <div className={perCategory ? 'sim-grid' : undefined}>
            {heatmaps.map(({ group, matrix }) => (
              <div key={group ?? 'all'} className="sim-item">
                {perCategory && <h4 className="sim-title">{group}</h4>}
                {matrix ? (
                  <SimilarityHeatmap
                    labels={matrix.units.map((u) => u.name)}
                    values={matrix.values}
                    title={`${METRIC_LABEL[metric]} similarity of the documents${group ? ` (${group})` : ''}`}
                    compact={perCategory}
                    max={scaleMax}
                    selectedCell={
                      panel && panel.group === group
                        ? [matrix.units.findIndex((u) => u.key === panel.a), matrix.units.findIndex((u) => u.key === panel.b)]
                        : null
                    }
                    onCell={(i, j) => setPanel({ group, a: matrix.units[i].key, b: matrix.units[j].key })}
                    cellTooltip={tooltip(matrix)}
                    setTip={setTip}
                  />
                ) : (
                  <p className="st-sub">
                    {onlySelected ? 'Fewer than two documents contain selected entities' : 'Fewer than two documents contain terms'} of
                    this kind.
                  </p>
                )}
              </div>
            ))}
          </div>
          {panelOpen && (
            <div className="sim-panel" role="region" aria-label="Shared terms">
              <div className="sim-panel-head">
                <strong>
                  {panelMatrix!.units[pi].name} × {panelMatrix!.units[pj].name}
                </strong>
                <span className="st-sub">
                  {METRIC_LABEL[metric]} {formatSimilarity(panelMatrix!.values[pi][pj])} · {panelRows.length} shared{' '}
                  {panelRows.length === 1 ? 'term' : 'terms'}
                  {panel!.group ? ` (${panel!.group})` : ''}
                </span>
                <span className="sim-panel-actions">
                  <button
                    type="button"
                    className="st-btn"
                    disabled={selectable.length === 0}
                    onClick={() => onSelect(selectable, !allSelected)}
                    title="Select the shared entities, e.g. to send the shared genes to Flame"
                  >
                    {allSelected ? 'Deselect' : 'Select'} {selectable.length} shared {selectable.length === 1 ? 'entity' : 'entities'}
                  </button>
                  <button type="button" className="st-btn" onClick={() => setPanel(null)} aria-label="Close the shared terms">
                    ×
                  </button>
                </span>
              </div>
              {panelRows.length === 0 ? (
                <p className="st-sub">These two have no term in common.</p>
              ) : (
                <ul className="sim-terms">
                  {panelRows.slice(0, 200).map((r) => {
                    const k = rowKey(r)
                    return (
                      <li key={r.group.id} className={k && selected.has(k) ? 'is-selected' : undefined} title={`${r.categoryLabel} · ${r.identifier}`}>
                        {r.name}
                      </li>
                    )
                  })}
                  {panelRows.length > 200 && <li className="st-sub">+{panelRows.length - 200} more</li>}
                </ul>
              )}
            </div>
          )}
        </>
      )}
    </ChartCard>
  )
}
