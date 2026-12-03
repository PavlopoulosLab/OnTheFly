// Statistics tab: frequencies of the extracted terms as summary figures, ranked bars, a word cloud and a
// documents × terms heatmap. Scope (sheet / document / all documents), category tabs and the selection are the
// same as in the Entities tab; clicking a bar or a word selects that entity (e.g. to send it to Flame).
import { useCallback, useMemo, useState } from 'react'
import { CATEGORY_BY_KEY } from '../categories'
import ScopeSwitch from '../components/ScopeSwitch'
import { OcrScopeNote } from '../components/OcrNotice'
import RunParameters from '../params/RunParameters'
import { docsInScope, runReport, scopeItem, type ParamItem } from '../params/runParams'
import { effectiveScope as resolveScope, type EntityScope } from '../components/sheets'
import { sectionsOf, targetName } from '../sections'
import { groupEntities } from '../tables/grouping'
import { buildRows, type EntityRow } from '../tables/rows'
import { tabsFor, tabSlug, type TabId } from '../tables/tabs'
import type { AppConfig, DocumentSection, LoadedDocument, Organism, ProteinInfo, SelectionProps } from '../types'
import { BarChart, ChartCard, fmt, Heatmap, Tooltip, WordCloud, type TooltipState } from './charts'
import DocumentSimilarity from './DocumentSimilarity'
import { perGroup, rowKey, statsCsv, summarise, termTargetMatrix, topTerms, valueOf, type Measure } from './stats'
import './stats.css'

interface StatisticsProps extends SelectionProps {
  docs: LoadedDocument[]
  activeDocId: string | null
  activeSection: DocumentSection | null
  scope: EntityScope
  onScope: (scope: EntityScope) => void
  proteinInfo: Record<string, ProteinInfo>
  organisms: Organism[]
  config: AppConfig | null
}

const TOP_CHOICES = [10, 20, 30, 50]

/** Short tag of each entity type, shown before the bars. */
const SHORT_GROUP: Record<string, string> = {
  'Genes/proteins': 'Gene',
  Chemicals: 'Chemical',
  Organisms: 'Organism',
  'Gene Ontology': 'GO',
  Tissues: 'Tissue',
  'Diseases & phenotypes': 'Disease',
  Environments: 'Environment',
}

export default function Statistics({
  docs,
  activeDocId,
  activeSection,
  scope,
  onScope,
  proteinInfo,
  selected,
  onSelect,
  organisms,
  config,
}: StatisticsProps) {
  const activeDoc = docs.find((d) => d.info.id === activeDocId)
  const eff = resolveScope(scope, docs.length, !!activeDoc, activeSection)
  const scopeDocId = eff === 'all' ? null : activeDocId
  const scopeSection = eff === 'sheet' ? activeSection : null

  const rows = useMemo(
    () => buildRows(groupEntities(docs, scopeDocId, scopeSection), docs, proteinInfo),
    [docs, scopeDocId, scopeSection, proteinInfo],
  )
  const tabs = useMemo(() => tabsFor(rows), [rows])
  const [tab, setTab] = useState<TabId>('all')
  const activeTab = tabs.some((t) => t.id === tab) ? tab : 'all'
  const [top, setTop] = useState(20)
  const [measure, setMeasure] = useState<Measure>('mentions')
  const [tip, setTip] = useState<TooltipState | null>(null)
  const [dropped, setDropped] = useState(0)

  const scopeName = eff === 'all' ? 'all documents' : activeDoc ? targetName(activeDoc.info, scopeSection) : 'document'
  const fileScope = scopeName.replace(/[^\w.-]+/g, '_').slice(0, 60)
  const multi = eff === 'all' && docs.filter((d) => d.annotation).length > 1
  const multiTargets = useMemo(() => {
    // Documents (and sheets) in the order they are open: the heatmap columns.
    return docs.flatMap((d) => {
      const sheets = sectionsOf(d.info)
      return sheets.length ? sheets.map((s) => targetName(d.info, s)) : [d.info.name]
    })
  }, [docs])

  const summary = useMemo(() => summarise(rows), [rows])
  const groups = useMemo(() => perGroup(rows), [rows])
  // Counting documents/sheets only makes sense across documents or across the sheets of a workbook.
  const canCountTargets = eff === 'all' || (!!activeDoc && eff === 'document' && sectionsOf(activeDoc.info).length > 0)
  const effMeasure: Measure = canCountTargets ? measure : 'mentions'
  const ranked = useMemo(() => topTerms(rows, activeTab, top, effMeasure), [rows, activeTab, top, effMeasure])
  const cloudRows = useMemo(() => topTerms(rows, activeTab, 80, 'mentions'), [rows, activeTab])
  const matrix = useMemo(
    // Terms found in at least two documents/sheets, most mentioned first: what the documents have in common.
    () => termTargetMatrix(topTerms(rows.filter((r) => r.docCounts.length > 1), activeTab, 25, 'mentions'), multiTargets),
    [rows, activeTab, multiTargets],
  )

  const toggle = useCallback((key: string, on: boolean) => onSelect([key], on), [onSelect])
  const onDropped = useCallback((n: number) => setDropped(n), [])
  const [similarityParams, setSimilarityParams] = useState<ParamItem[]>([])
  const onSimilarityParams = useCallback((items: ParamItem[]) => setSimilarityParams(items), [])

  const anyAnnotating = docs.some((d) => d.status === 'annotating' || (d.status === 'ready' && !d.pageTexts))
  if (!docs.some((d) => d.annotation && d.pageTexts)) {
    return (
      <div className="st-root">
        <h2 className="panel-title">Statistics</h2>
        <div className="empty-state compact">
          <p>
            {anyAnnotating ? (
              <>
                <span className="spinner" aria-hidden="true" /> Annotating… the statistics will appear here.
              </>
            ) : (
              'Frequencies of the genes, chemicals, diseases and other terms found in your documents will be shown here.'
            )}
          </p>
        </div>
      </div>
    )
  }

  const tooltipOf = (r: EntityRow) => (
    <>
      <strong>{r.name}</strong>
      <div className="st-tip-muted">
        {r.categoryLabel}
        {r.group.ambiguous ? ` · ambiguous (${r.group.candidates.length} candidates)` : ` · ${r.identifier}`}
      </div>
      <div>
        {fmt(r.mentionCount)} {r.mentionCount === 1 ? 'mention' : 'mentions'} in {fmt(r.docCounts.length)}{' '}
        {r.docCounts.length === 1 ? 'document/sheet' : 'documents/sheets'}
      </div>
      <div className="st-tip-muted">Written as: {r.group.surfaces.slice(0, 4).map((s) => `${s.text} ×${s.count}`).join(', ')}</div>
      <div className="st-tip-hint">
        {rowKey(r) === null ? 'Ambiguous: choose the candidate in the Entities tab' : selected.has(rowKey(r)!) ? 'Selected · click to deselect' : 'Click to select'}
      </div>
    </>
  )

  const tagOf = (r: EntityRow) => {
    const c = CATEGORY_BY_KEY[r.group.categories[0]]
    return { text: r.group.categories.length > 1 ? 'Ambiguous' : SHORT_GROUP[c.group], color: c.color }
  }
  const measureName = effMeasure === 'mentions' ? 'mentions' : 'documents/sheets'
  const tabLabel = tabs.find((t) => t.id === activeTab)?.label ?? 'All sources'

  return (
    <div className="st-root">
      <div className="panel-head">
        <h2 className="panel-title">Statistics</h2>
        <ScopeSwitch
          name="stats-scope"
          label="Statistics of"
          effectiveScope={eff}
          onScope={onScope}
          activeSection={activeSection}
          hasActiveDoc={!!activeDoc}
          docCount={docs.length}
        />
      </div>

      <OcrScopeNote docs={docsInScope(eff, docs, activeDoc)} />
      <RunParameters
        view="Statistics"
        report={runReport(docsInScope(eff, docs, activeDoc), scopeSection, organisms, config, [
          scopeItem(eff, activeDoc, scopeSection, docs.length),
          { label: 'Category tab', value: tabLabel },
          {
            label: 'Most frequent terms',
            value: `top ${top}, ranked by ${measureName}${canCountTargets ? '' : ' (documents/sheets count only across documents or sheets)'}`,
          },
          { label: 'Word cloud', value: 'up to 80 terms, sized by mentions' },
          ...(multi ? [{ label: 'Terms shared by documents', value: 'up to 25 terms found in two or more documents/sheets' }] : []),
          ...similarityParams,
        ])}
      />

      <dl className="st-tiles" aria-label={`Summary for ${scopeName}`}>
        <Tile label="Distinct entities" value={summary.entities} note="duplicates merged" />
        <Tile label="Mentions" value={summary.mentions} note="highlighted matches" />
        <Tile label="Genes/proteins" value={summary.genes} note="unambiguous" />
        <Tile label="Repeated terms" value={summary.repeated} note="mentioned more than once" />
        <Tile label="Ambiguous" value={summary.ambiguous} note="several candidates" />
        <Tile label={summary.targets === 1 ? 'Document/sheet' : 'Documents/sheets'} value={summary.targets} note="with entities" />
      </dl>

      <ChartCard
        title="Entity types"
        subtitle="Distinct entities per type (mentions in the tooltip)."
        fileBase={`onthefly_${fileScope}_entity_types`}
        csv={() => statsCsv(['Entity type', 'Distinct entities', 'Mentions'], groups.map((g) => [g.group, g.entities, g.mentions]))}
        table={
          <table className="st-table">
            <thead>
              <tr>
                <th scope="col">Entity type</th>
                <th scope="col">Distinct entities</th>
                <th scope="col">Mentions</th>
              </tr>
            </thead>
            <tbody>
              {groups.map((g) => (
                <tr key={g.group}>
                  <th scope="row">{g.group}</th>
                  <td>{fmt(g.entities)}</td>
                  <td>{fmt(g.mentions)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        }
      >
        <BarChart
          valueName="distinct entities"
          setTip={setTip}
          labelWidth={200}
          items={groups.map((g) => ({
            key: g.group,
            label: g.group,
            value: g.entities,
            selectKey: null,
            selected: false,
            tooltip: (
              <>
                <strong>{g.group}</strong>
                <div>
                  {fmt(g.entities)} distinct {g.entities === 1 ? 'entity' : 'entities'} · {fmt(g.mentions)} mentions
                </div>
              </>
            ),
          }))}
        />
      </ChartCard>

      <div className="et-tabs st-tabs" role="tablist" aria-label="Entity categories for the charts below">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            className="et-tab"
            aria-selected={t.id === activeTab}
            tabIndex={t.id === activeTab ? 0 : -1}
            onClick={() => setTab(t.id)}
          >
            {t.color && <span className="et-swatch" style={{ background: t.color }} aria-hidden="true" />}
            {t.label} <span className="et-tab-count">({t.count})</span>
          </button>
        ))}
      </div>

      <ChartCard
        title={`Most frequent terms — ${tabLabel}`}
        subtitle={
          <>
            Top {Math.min(top, ranked.length)} by {measureName}. Click a bar to select the entity (selected: ✓ and a different shade).
          </>
        }
        fileBase={`onthefly_${fileScope}_${tabSlug(activeTab)}_top_terms`}
        csv={() =>
          statsCsv(
            ['Rank', 'Name', 'Entity type', 'Identifier', 'Mentions', 'Documents/sheets'],
            ranked.map((r, i) => [i + 1, r.name, r.categoryLabel, r.identifier, r.mentionCount, r.docCounts.length]),
          )
        }
        controls={
          <>
            <label className="st-control">
              Show{' '}
              <select value={top} onChange={(e) => setTop(Number(e.target.value))}>
                {TOP_CHOICES.map((n) => (
                  <option key={n} value={n}>
                    top {n}
                  </option>
                ))}
              </select>
            </label>
            {canCountTargets && (
              <label className="st-control">
                by{' '}
                <select value={measure} onChange={(e) => setMeasure(e.target.value as Measure)}>
                  <option value="mentions">mentions</option>
                  <option value="documents">documents/sheets</option>
                </select>
              </label>
            )}
          </>
        }
        table={<RankTable rows={ranked} />}
      >
        <BarChart
          valueName={measureName}
          setTip={setTip}
          onToggle={toggle}
          items={ranked.map((r) => ({
            key: r.group.id,
            label: r.name,
            tag: tagOf(r),
            value: valueOf(r, effMeasure),
            selectKey: rowKey(r),
            selected: rowKey(r) !== null && selected.has(rowKey(r)!),
            tooltip: tooltipOf(r),
          }))}
        />
      </ChartCard>

      <ChartCard
        title={`Word cloud — ${tabLabel}`}
        subtitle={
          <>
            The {fmt(cloudRows.length)} most frequent terms; size and colour show the number of mentions. Click a word
            to select it.{dropped > 0 && ` ${dropped} less frequent ${dropped === 1 ? 'term does' : 'terms do'} not fit.`}
          </>
        }
        fileBase={`onthefly_${fileScope}_${tabSlug(activeTab)}_wordcloud`}
        csv={() => statsCsv(['Name', 'Entity type', 'Mentions'], cloudRows.map((r) => [r.name, r.categoryLabel, r.mentionCount]))}
        table={<RankTable rows={cloudRows} />}
      >
        <WordCloud
          setTip={setTip}
          onToggle={toggle}
          onDropped={onDropped}
          items={cloudRows.map((r) => ({
            key: r.group.id,
            text: r.name,
            weight: r.mentionCount,
            selectKey: rowKey(r),
            selected: rowKey(r) !== null && selected.has(rowKey(r)!),
            tooltip: tooltipOf(r),
          }))}
        />
      </ChartCard>

      <DocumentSimilarity
        rows={rows}
        docs={docs}
        selected={selected}
        onSelect={onSelect}
        setTip={setTip}
        fileScope={fileScope}
        onParams={onSimilarityParams}
      />

      {multi && matrix.targets.length > 1 && matrix.rows.length > 0 && (
        <ChartCard
          title={`Terms shared by documents — ${tabLabel}`}
          subtitle={`The ${matrix.rows.length} most mentioned terms that occur in two or more documents/sheets, with their mentions in each; the stronger the blue, the more mentions.`}
          fileBase={`onthefly_all_documents_${tabSlug(activeTab)}_terms_by_document`}
          csv={() => statsCsv(['Name', ...matrix.targets], matrix.rows.map((r, i) => [r.name, ...matrix.counts[i]]))}
          table={
            <table className="st-table">
              <thead>
                <tr>
                  <th scope="col">Term</th>
                  {matrix.targets.map((t) => (
                    <th key={t} scope="col">
                      {t}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {matrix.rows.map((r, i) => (
                  <tr key={r.group.id}>
                    <th scope="row">{r.name}</th>
                    {matrix.counts[i].map((v, j) => (
                      <td key={j}>{v || ''}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          }
        >
          <Heatmap
            rowLabels={matrix.rows.map((r) => r.name)}
            colLabels={matrix.targets}
            counts={matrix.counts}
            max={matrix.max}
            setTip={setTip}
            rowTooltip={(i, j) => (
              <>
                <strong>{matrix.rows[i].name}</strong>
                <div className="st-tip-muted">{matrix.targets[j]}</div>
                <div>
                  {fmt(matrix.counts[i][j])} {matrix.counts[i][j] === 1 ? 'mention' : 'mentions'}
                </div>
              </>
            )}
          />
        </ChartCard>
      )}

      <Tooltip tip={tip} />
    </div>
  )
}

function Tile({ label, value, note }: { label: string; value: number; note: string }) {
  return (
    <div className="st-tile">
      <dt>{label}</dt>
      <dd>
        <span className="st-tile-value">{fmt(value)}</span>
        <span className="st-tile-note">{note}</span>
      </dd>
    </div>
  )
}

function RankTable({ rows }: { rows: EntityRow[] }) {
  return (
    <table className="st-table">
      <thead>
        <tr>
          <th scope="col">#</th>
          <th scope="col">Name</th>
          <th scope="col">Entity type</th>
          <th scope="col">Mentions</th>
          <th scope="col">Documents/sheets</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={r.group.id}>
            <td>{i + 1}</td>
            <th scope="row">{r.name}</th>
            <td>{r.categoryLabel}</td>
            <td>{fmt(r.mentionCount)}</td>
            <td>{fmt(r.docCounts.length)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}
