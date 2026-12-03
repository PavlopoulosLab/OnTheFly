// "Co-occurrence analysis" view: co-occurrence networks of the terms of a sheet, a document or all documents, at sentence,
// paragraph or document (abstract) level, with several layouts, entity-type filters, zoom/pan/drag, and the
// sentences behind each link.
import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { CATEGORIES, CATEGORY_BY_KEY } from '../categories'
import ScopeSwitch from '../components/ScopeSwitch'
import RunParameters from '../params/RunParameters'
import { docsInScope, runReport, scopeItem } from '../params/runParams'
import { effectiveScope as resolveScope, type EntityScope } from '../components/sheets'
import { targetName } from '../sections'
import { groupEntities, type Mention } from '../tables/grouping'
import { buildRows, type EntityRow } from '../tables/rows'
import { CATEGORY_GROUPS, rowInTab, type CategoryGroup } from '../tables/tabs'
import type { AppConfig, DocumentSection, LoadedDocument, Organism, ProteinInfo, SelectionProps } from '../types'
import { fmt, usePalette, useWidth } from './charts'
import { checkKnown, type KnownSource } from '../api'
import { ExportButton } from '../export/ExportDialog'
import { ProgressBar } from '../components/Progress'
import { exportNetwork } from './networkExport'
import ViewerLinks from './ViewerLinks'
import { BUNDLE_LIGHT, BUNDLE_STRONG, bundleEdges, smoothPath } from './bundling'
import { circleLayout, concentricLayout, coOccurrence, forceLayout, type CoEdge, type CoLevel, type Evidence, type Point, type Unit } from './network'
import { describeRelation, RELATION_BY_TYPE, RELATIONS, type RelationType } from './relations'
import { rowKey, statsCsv } from './stats'
import './stats.css'

type Layout = 'force' | 'grouped' | 'circle' | 'concentric'
type Strength = 'count' | 'dice' | 'significance' | 'npmi'
type Significance = 'all' | '0.05' | '0.01'
type SizeBy = 'mentions' | 'degree'
type Labels = 'all' | 'large' | 'none'
type Bundling = 'off' | 'light' | 'strong'

/** Evidence items shown per document before "Show all". */
const EVIDENCE_PER_DOC = 4
/** Characters of context kept around the two terms in an evidence sentence. */
const CONTEXT = 140

interface NetworkViewProps extends SelectionProps {
  docs: LoadedDocument[]
  activeDocId: string | null
  activeSection: DocumentSection | null
  scope: EntityScope
  onScope: (scope: EntityScope) => void
  proteinInfo: Record<string, ProteinInfo>
  /** Shows a mention in the Document view. */
  onFocusMention?: (m: Mention) => void
  organisms?: Organism[]
  config?: AppConfig | null
}

const HEIGHT = 620
/** Pairs per known-associations request (the server accepts up to 5,000). */
const KNOWN_BATCH = 2000
const LEVELS: { value: CoLevel; label: string; hint: string }[] = [
  { value: 'sentence', label: 'Sentence', hint: 'linked when mentioned in the same sentence (in tables: the same row)' },
  { value: 'paragraph', label: 'Paragraph', hint: 'linked when mentioned in the same paragraph' },
  {
    value: 'document',
    label: 'Document / abstract',
    hint: 'linked when mentioned in the same document or sheet, as in abstract-based co-occurrence (most useful with All documents)',
  },
]
const LAYOUTS: { value: Layout; label: string }[] = [
  { value: 'force', label: 'Force-directed' },
  { value: 'grouped', label: 'Grouped by entity type' },
  { value: 'circle', label: 'Circle (by type)' },
  { value: 'concentric', label: 'Concentric (by links)' },
]

function truncate(s: string, n: number) {
  return s.length > n ? `${s.slice(0, n - 1)}…` : s
}

function download(name: string, type: string, data: string) {
  const url = URL.createObjectURL(new Blob([data], { type }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 0)
}

/** Main group of a row (its first category's), used for colours and the grouped layout. */
const groupOfRow = (r: EntityRow): CategoryGroup => CATEGORY_BY_KEY[r.group.categories[0]].group

export default function NetworkView({
  docs,
  activeDocId,
  activeSection,
  scope,
  onScope,
  proteinInfo,
  selected,
  onSelect,
  onFocusMention,
  organisms,
  config,
}: NetworkViewProps) {
  const P = usePalette()
  const activeDoc = docs.find((d) => d.info.id === activeDocId)
  const eff = resolveScope(scope, docs.length, !!activeDoc, activeSection)
  const scopeDocId = eff === 'all' ? null : activeDocId
  const scopeSection = eff === 'sheet' ? activeSection : null

  const [level, setLevel] = useState<CoLevel>('sentence')
  const [layout, setLayout] = useState<Layout>('force')
  const [maxNodes, setMaxNodes] = useState(50)
  const [minWeight, setMinWeight] = useState(1)
  const [strength, setStrength] = useState<Strength>('count')
  const [sizeBy, setSizeBy] = useState<SizeBy>('mentions')
  const [labels, setLabels] = useState<Labels>('all')
  const [hiddenGroups, setHiddenGroups] = useState<ReadonlySet<CategoryGroup>>(new Set())
  const [hover, setHover] = useState<string | null>(null)
  const [focusNode, setFocusNode] = useState<string | null>(null)
  const [focusEdge, setFocusEdge] = useState<CoEdge | null>(null)
  const [view, setView] = useState({ k: 1, x: 0, y: 0 })
  const [moved, setMoved] = useState<ReadonlyMap<string, Point>>(new Map())
  /** Positions the bundles were computed for (updated when a drag ends, not on every move). */
  const [settled, setSettled] = useState<ReadonlyMap<string, Point>>(new Map())
  const [bundling, setBundling] = useState<Bundling>('off')
  const [expandedDocs, setExpandedDocs] = useState<ReadonlySet<string>>(new Set())
  const [significance, setSignificance] = useState<Significance>('all')
  const [colorByRelation, setColorByRelation] = useState(true)
  const [hiddenRelations, setHiddenRelations] = useState<ReadonlySet<RelationType | 'none'>>(new Set())
  /** Known associations per link key "a|b": from STRING, DISEASES, TISSUES (checked on request). */
  const [known, setKnown] = useState<ReadonlyMap<string, { checked: boolean; known: boolean; sources: KnownSource[] }>>(new Map())
  const [knownState, setKnownState] = useState<{ busy: boolean; notes: string[]; error: string | null; done?: number; total?: number }>({
    busy: false,
    notes: [],
    error: null,
  })
  const [knownFilter, setKnownFilter] = useState<'all' | 'known' | 'new'>('all')

  const rows = useMemo(
    () => buildRows(groupEntities(docs, scopeDocId, scopeSection), docs, proteinInfo),
    [docs, scopeDocId, scopeSection, proteinInfo],
  )
  const presentGroups = useMemo(() => CATEGORY_GROUPS.filter((g) => rows.some((r) => rowInTab(r, g))), [rows])
  const visibleRows = useMemo(
    () => rows.filter((r) => presentGroups.some((g) => !hiddenGroups.has(g) && rowInTab(r, g))),
    [rows, presentGroups, hiddenGroups],
  )
  const full = useMemo(
    () =>
      coOccurrence(visibleRows, docs, level, maxNodes, minWeight, {
        docIds: scopeDocId ? new Set([scopeDocId]) : null,
        section: scopeSection,
      }),
    [visibleRows, docs, level, maxNodes, minWeight, scopeDocId, scopeSection],
  )
  /** Relation types found in the links, with how many links state each (as their main relation). */
  const relationCounts = useMemo(() => {
    const m = new Map<RelationType | 'none', number>()
    for (const e of full.edges) m.set(e.main?.type ?? 'none', (m.get(e.main?.type ?? 'none') ?? 0) + 1)
    return m
  }, [full])
  const net = useMemo(() => {
    const maxQ = significance === 'all' ? Infinity : Number(significance)
    const edges = full.edges.filter((e) => {
      if (e.q >= maxQ) return false
      // Relations are not classified at document level (and their legend is hidden there).
      if (level !== 'document' && hiddenRelations.has(e.main?.type ?? 'none')) return false
      if (knownFilter === 'all') return true
      const k = known.get(`${e.a}|${e.b}`)
      return knownFilter === 'known' ? !!k?.known : !!k?.checked && !k.known
    })
    const linked = new Set(edges.flatMap((e) => [e.a, e.b]))
    return { ...full, edges, nodes: full.nodes.filter((r) => linked.has(r.group.id)) }
  }, [full, level, significance, hiddenRelations, knownFilter, known])

  /** Checks every link between unambiguous terms against STRING, DISEASES and TISSUES. */
  const runKnownCheck = async () => {
    const refOf = (id: string) => {
      const r = full.nodes.find((n) => n.group.id === id)
      return r && !r.group.ambiguous ? r.group.candidates[0] : null
    }
    const items = full.edges.flatMap((e) => {
      const a = refOf(e.a)
      const b = refOf(e.b)
      return a && b ? [{ key: `${e.a}|${e.b}`, a: { type: a.type, id: a.id }, b: { type: b.type, id: b.id } }] : []
    })
    const geneTypes = items.flatMap((x) => [x.a.type, x.b.type]).filter((t) => t > 0)
    const counts = new Map<number, number>()
    for (const t of geneTypes) counts.set(t, (counts.get(t) ?? 0) + 1)
    const taxid = [...counts].sort((x, y) => y[1] - x[1])[0]?.[0] ?? activeDoc?.taxid ?? 9606
    // Genes of another organism cannot be looked up together with these.
    const usable = items.filter((x) => (x.a.type <= 0 || x.a.type === taxid) && (x.b.type <= 0 || x.b.type === taxid))
    setKnownState({ busy: true, notes: [], error: null })
    try {
      // The server takes at most 5,000 pairs per request: large networks are checked in batches.
      const results = new Map<string, { checked: boolean; known: boolean; sources: KnownSource[] }>()
      const notes = new Set<string>()
      const batches = Math.max(1, Math.ceil(usable.length / KNOWN_BATCH))
      for (let i = 0; i < usable.length; i += KNOWN_BATCH) {
        setKnownState({ busy: true, notes: [], error: null, done: i / KNOWN_BATCH, total: batches })
        const batch = usable.slice(i, i + KNOWN_BATCH)
        const res = await checkKnown(taxid, batch.map(({ a, b }) => ({ a, b })))
        batch.forEach((x, j) => results.set(x.key, res.results[j]))
        res.notes.forEach((n) => notes.add(n))
      }
      setKnown(results)
      setKnownState({ busy: false, notes: [...notes], error: null })
    } catch (e) {
      setKnownState({ busy: false, notes: [], error: e instanceof Error ? e.message : 'The databases could not be checked.' })
    }
  }
  const knownCounts = useMemo(() => {
    let k = 0
    let n = 0
    for (const e of full.edges) {
      const r = known.get(`${e.a}|${e.b}`)
      if (r?.known) k++
      else if (r?.checked) n++
    }
    return { known: k, novel: n, unchecked: full.edges.length - k - n }
  }, [full, known])
  const byId = useMemo(() => new Map(net.nodes.map((r) => [r.group.id, r])), [net])
  const adjacency = useMemo(() => {
    const m = new Map<string, { other: string; edge: CoEdge }[]>()
    for (const e of net.edges) {
      if (!m.has(e.a)) m.set(e.a, [])
      if (!m.has(e.b)) m.set(e.b, [])
      m.get(e.a)!.push({ other: e.b, edge: e })
      m.get(e.b)!.push({ other: e.a, edge: e })
    }
    return m
  }, [net])
  const degree = (id: string) => adjacency.get(id)?.length ?? 0

  const [wrap, measured] = useWidth<HTMLDivElement>()
  const width = Math.max(360, measured)
  const ordered = useMemo(
    () =>
      [...net.nodes]
        .sort(
          (a, b) =>
            CATEGORIES.findIndex((c) => c.key === a.group.categories[0]) - CATEGORIES.findIndex((c) => c.key === b.group.categories[0]) ||
            b.mentionCount - a.mentionCount,
        )
        .map((r) => r.group.id),
    [net],
  )
  const basePos = useMemo(() => {
    const ids = net.nodes.map((r) => r.group.id)
    if (layout === 'circle') return circleLayout(ordered, width, HEIGHT)
    if (layout === 'concentric') return concentricLayout(ids, (id) => adjacency.get(id)?.length ?? 0, width, HEIGHT)
    return forceLayout(ids, net.edges, width, HEIGHT, 300, layout === 'grouped' ? (id) => groupOfRow(byId.get(id)!) : undefined)
  }, [net, layout, width, ordered, adjacency, byId])
  // New data or layout: forget dragged positions and the zoom.
  useEffect(() => {
    setMoved(new Map())
    setSettled(new Map())
    setView({ k: 1, x: 0, y: 0 })
    setFocusEdge(null)
  }, [basePos])
  useEffect(() => setExpandedDocs(new Set()), [focusEdge])
  // Close the link details when a filter hides that link.
  useEffect(() => {
    if (focusEdge && !net.edges.includes(focusEdge)) setFocusEdge(null)
  }, [net, focusEdge])
  const posOf = (id: string) => moved.get(id) ?? basePos.get(id)!

  // ---- edge bundling (force-directed, Holten & van Wijk 2009), on the settled positions
  const bundles = useMemo(() => {
    if (bundling === 'off' || net.edges.length === 0) return null
    const at = (id: string) => settled.get(id) ?? basePos.get(id)!
    const lines = bundleEdges(
      net.edges.map((e) => ({ p: at(e.a), q: at(e.b) })),
      bundling === 'strong' ? BUNDLE_STRONG : BUNDLE_LIGHT,
    )
    return new Map(net.edges.map((e, i) => [e, lines[i]]))
  }, [bundling, net, basePos, settled])

  // ---- zoom (wheel), pan (drag the background), drag nodes
  const svgRef = useRef<SVGSVGElement>(null)
  useEffect(() => {
    const svg = svgRef.current
    if (!svg) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const rect = svg.getBoundingClientRect()
      const mx = e.clientX - rect.left
      const my = e.clientY - rect.top
      setView((v) => {
        const k = Math.min(6, Math.max(0.3, v.k * Math.exp(-e.deltaY * 0.0015)))
        return { k, x: mx - ((mx - v.x) * k) / v.k, y: my - ((my - v.y) * k) / v.k }
      })
    }
    svg.addEventListener('wheel', onWheel, { passive: false })
    return () => svg.removeEventListener('wheel', onWheel)
  }, [net.nodes.length > 0])
  const drag = useRef<{ kind: 'pan' | 'node'; id?: string; x: number; y: number; moved: boolean } | null>(null)
  const onPointerDown = (e: ReactPointerEvent<SVGSVGElement>, id?: string) => {
    e.stopPropagation()
    ;(e.currentTarget as Element).setPointerCapture?.(e.pointerId)
    drag.current = { kind: id ? 'node' : 'pan', id, x: e.clientX, y: e.clientY, moved: false }
  }
  const onPointerMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    const d = drag.current
    if (!d) return
    const dx = e.clientX - d.x
    const dy = e.clientY - d.y
    if (Math.abs(dx) + Math.abs(dy) > 2) d.moved = true
    d.x = e.clientX
    d.y = e.clientY
    if (d.kind === 'pan') setView((v) => ({ ...v, x: v.x + dx, y: v.y + dy }))
    else if (d.id) {
      const p = posOf(d.id)
      setMoved((m) => new Map(m).set(d.id!, { x: p.x + dx / view.k, y: p.y + dy / view.k }))
    }
  }
  const onPointerUp = () => {
    const d = drag.current
    drag.current = null
    if (d?.kind === 'node' && d.moved) setSettled(moved)
    if (d?.kind === 'node' && d.id && !d.moved) {
      setFocusNode(d.id)
      setFocusEdge(null)
    } else if (d?.kind === 'pan' && !d.moved) {
      setFocusNode(null)
      setFocusEdge(null)
    }
  }

  // ---- drawing helpers
  const value = (e: CoEdge) =>
    strength === 'dice' ? e.dice : strength === 'significance' ? Math.min(30, -Math.log10(Math.max(1e-300, e.q))) : strength === 'npmi' ? Math.max(0, e.npmi) : e.weight
  const relationColor = (e: CoEdge) => (e.main ? RELATION_BY_TYPE[e.main.type].color : null)
  const fmtP = (v: number) => (v < 1e-4 ? v.toExponential(1) : v < 0.01 ? v.toFixed(4) : v.toFixed(3))
  const maxValue = Math.max(1e-9, ...net.edges.map(value))
  const maxMentions = Math.max(1, ...net.nodes.map((r) => r.mentionCount))
  const maxDegree = Math.max(1, ...net.nodes.map((r) => degree(r.group.id)))
  const radius = (r: EntityRow) =>
    5 + 12 * Math.sqrt(sizeBy === 'degree' ? degree(r.group.id) / maxDegree : r.mentionCount / maxMentions)
  const colorOf = (r: EntityRow) => (r.group.categories.length > 1 ? P.ink2 : CATEGORY_BY_KEY[r.group.categories[0]].color)
  const showLabel = (r: EntityRow) =>
    labels === 'all' || (labels === 'large' && radius(r) > 10) || hover === r.group.id || focusNode === r.group.id
  const active = hover ?? focusNode
  const near = active ? new Set((adjacency.get(active) ?? []).map((n) => n.other)) : null

  const scopeName = eff === 'all' ? 'all documents' : activeDoc ? targetName(activeDoc.info, scopeSection) : 'document'
  const fileBase = `onthefly_${scopeName.replace(/[^\w.-]+/g, '_').slice(0, 60)}_${level}_network`

  const downloadCsv = () =>
    download(
      `${fileBase}.csv`,
      'text/csv;charset=utf-8',
      '﻿' +
        statsCsv(
          ['Term A', 'Type A', 'Term B', 'Type B', 'Co-occurrences', 'Expected', 'Dice', 'PMI', 'NPMI', 'Fisher p', 'FDR q', 'Main relation', 'Direction', 'Relations (A→B / B→A / undirected / negated)', 'Known', 'Known in'],
          net.edges.map((e) => [
            byId.get(e.a)!.name,
            byId.get(e.a)!.categoryLabel,
            byId.get(e.b)!.name,
            byId.get(e.b)!.categoryLabel,
            e.weight,
            e.expected.toFixed(2),
            e.dice.toFixed(3),
            e.pmi.toFixed(3),
            e.npmi.toFixed(3),
            e.p.toExponential(3),
            e.q.toExponential(3),
            e.main ? RELATION_BY_TYPE[e.main.type].verb : '',
            e.main ? (e.main.direction === 'ab' ? 'A→B' : e.main.direction === 'ba' ? 'B→A' : 'undirected') : '',
            Object.entries(e.relations)
              .map(([t, c]) => `${t}: ${c!.ab}/${c!.ba}/${c!.none}/${c!.negated}`)
              .join('; '),
            (() => {
              const k = known.get(`${e.a}|${e.b}`)
              return !k ? 'not checked' : k.known ? 'yes' : k.checked ? 'no' : 'not checkable'
            })(),
            (known.get(`${e.a}|${e.b}`)?.sources ?? []).map((s) => `${s.db} ${s.channel}${s.score != null ? ` ${s.score}` : ''}`).join('; '),
          ]),
        ),
    )

  /** Mentions of the two terms of a link inside a unit (index 0: first term, 1: second). */
  const marksIn = (u: Unit, e: CoEdge) =>
    [byId.get(e.a)!, byId.get(e.b)!]
      .flatMap((r, i) =>
        r.group.mentions
          .filter((m) => m.docId === u.docId && m.page === u.page && m.start >= u.start && m.end <= u.end)
          .map((m) => ({ ...m, i })),
      )
      .sort((x, y) => x.start - y.start)

  /** A unit's text around the two terms (CONTEXT characters on either side), both terms highlighted. */
  const snippet = (u: Unit, e: CoEdge) => {
    const doc = docs.find((d) => d.info.id === u.docId)
    const text = doc?.pageTexts?.[u.page] ?? ''
    const marks = marksIn(u, e)
    if (marks.length === 0) return <span>{text.slice(u.start, u.end).replace(/\s+/g, ' ').trim()}</span>
    const from = Math.max(u.start, marks[0].start - CONTEXT)
    const to = Math.min(u.end, marks[marks.length - 1].end + CONTEXT)
    const parts: React.ReactNode[] = [from > u.start ? '… ' : '']
    let at = from
    for (const m of marks) {
      if (m.start < at) continue
      parts.push(text.slice(at, m.start).replace(/\s+/g, ' '))
      parts.push(
        <mark key={m.start} className={`nw-mark nw-mark-${m.i}`}>
          {text.slice(m.start, m.end)}
        </mark>,
      )
      at = m.end
    }
    parts.push(text.slice(at, to).replace(/\s+/g, ' '))
    if (to < u.end) parts.push(' …')
    return <span>{parts}</span>
  }

  /** The evidence of a link, grouped by document (in document order). */
  const evidenceByDoc = (e: CoEdge) => {
    const groups = new Map<string, Evidence[]>()
    for (const ev of e.evidence) {
      if (!groups.has(ev.unit.docId)) groups.set(ev.unit.docId, [])
      groups.get(ev.unit.docId)!.push(ev)
    }
    return [...groups].map(([docId, units]) => ({ doc: docs.find((d) => d.info.id === docId), docId, units }))
  }

  if (!docs.some((d) => d.annotation && d.pageTexts)) {
    return (
      <div className="st-root">
        <h2 className="panel-title">Co-occurrence analysis</h2>
        <div className="empty-state compact">
          <p>Co-occurrence networks of the genes, chemicals, diseases and other terms will be shown here once a document is annotated.</p>
        </div>
      </div>
    )
  }

  const focusRow = focusNode ? byId.get(focusNode) : undefined
  const focusKey = focusRow ? rowKey(focusRow) : null

  return (
    <div className="st-root nw-root">
      <div className="panel-head">
        <h2 className="panel-title">Co-occurrence analysis</h2>
        <ScopeSwitch
          name="network-scope"
          label="Network of"
          effectiveScope={eff}
          onScope={onScope}
          activeSection={activeSection}
          hasActiveDoc={!!activeDoc}
          docCount={docs.length}
        />
      </div>

      <RunParameters
        view="Co-occurrence analysis"
        report={runReport(docsInScope(eff, docs, activeDoc), scopeSection, organisms ?? [], config ?? null, [
          scopeItem(eff, activeDoc, scopeSection, docs.length),
          { label: 'Co-occurrence unit', value: `${LEVELS.find((l) => l.value === level)!.label} (${fmt(full.totalUnits)} units)` },
          {
            label: 'Entity types',
            value: hiddenGroups.size === 0 ? 'all annotated' : CATEGORY_GROUPS.filter((g) => !hiddenGroups.has(g)).join(', '),
          },
          { label: 'Terms', value: `the ${maxNodes} most mentioned; links with at least ${minWeight} co-occurrence${minWeight === 1 ? '' : 's'}` },
          {
            label: 'Statistics',
            value: `one-sided Fisher exact test per pair, Benjamini–Hochberg FDR over ${fmt(full.tests)} pairs; PMI/NPMI; ${significance === 'all' ? 'all links shown' : `links with q < ${significance} shown`}`,
          },
          {
            label: 'Relations',
            value: level === 'document' ? 'not classified at document level' : 'rule-based trigger words between the two terms (passive voice and negation handled)',
          },
          ...(known.size > 0
            ? [{ label: 'Known associations', value: 'STRING (score ≥ 0.4), DISEASES and TISSUES (knowledge, experiments), JensenLab knowledge' }]
            : []),
          { label: 'Link strength', value: strength === 'dice' ? 'Dice coefficient' : strength === 'significance' ? '−log10 FDR q' : strength === 'npmi' ? 'NPMI' : 'co-occurrence count' },
          { label: 'Layout', value: `${LAYOUTS.find((l) => l.value === layout)!.label}${bundling === 'off' ? '' : `, ${bundling} edge bundling`}` },
        ])}
      />

      <div className="nw-controls">
        <div className="nw-segment" role="radiogroup" aria-label="Co-occurrence unit">
          <span className="nw-label">Co-occurrence in the same</span>
          {LEVELS.map((l) => (
            <button key={l.value} type="button" role="radio" aria-checked={level === l.value} title={l.hint} onClick={() => setLevel(l.value)}>
              {l.label}
            </button>
          ))}
        </div>
        <label className="st-control">
          Layout{' '}
          <select value={layout} onChange={(e) => setLayout(e.target.value as Layout)}>
            {LAYOUTS.map((l) => (
              <option key={l.value} value={l.value}>
                {l.label}
              </option>
            ))}
          </select>
        </label>
        <label className="st-control">
          Terms{' '}
          <select value={maxNodes} onChange={(e) => setMaxNodes(Number(e.target.value))}>
            {[25, 50, 100, 150].map((n) => (
              <option key={n} value={n}>
                top {n}
              </option>
            ))}
          </select>
        </label>
        <label className="st-control">
          Links seen{' '}
          <select value={minWeight} onChange={(e) => setMinWeight(Number(e.target.value))}>
            {[1, 2, 3, 5, 10].map((n) => (
              <option key={n} value={n}>
                ≥ {n}×
              </option>
            ))}
          </select>
        </label>
        <label className="st-control" title="One-sided Fisher exact test per link, Benjamini–Hochberg false discovery rate over all pairs">
          Links shown{' '}
          <select value={significance} onChange={(e) => setSignificance(e.target.value as Significance)}>
            <option value="all">all</option>
            <option value="0.05">significant (FDR &lt; 0.05)</option>
            <option value="0.01">significant (FDR &lt; 0.01)</option>
          </select>
        </label>
        <label className="st-control">
          Link strength{' '}
          <select value={strength} onChange={(e) => setStrength(e.target.value as Strength)}>
            <option value="count">co-occurrences</option>
            <option value="dice">Dice coefficient</option>
            <option value="significance">significance (−log10 q)</option>
            <option value="npmi">NPMI</option>
          </select>
        </label>
        <label className="st-control">
          Node size{' '}
          <select value={sizeBy} onChange={(e) => setSizeBy(e.target.value as SizeBy)}>
            <option value="mentions">mentions</option>
            <option value="degree">links</option>
          </select>
        </label>
        <label className="st-control" title="Force-directed edge bundling: similar links are drawn together, so that dense networks become readable">
          Edge bundling{' '}
          <select value={bundling} onChange={(e) => setBundling(e.target.value as Bundling)}>
            <option value="off">off</option>
            <option value="light">light</option>
            <option value="strong">strong</option>
          </select>
        </label>
        <label className="st-control">
          Labels{' '}
          <select value={labels} onChange={(e) => setLabels(e.target.value as Labels)}>
            <option value="all">all</option>
            <option value="large">large nodes</option>
            <option value="none">on hover</option>
          </select>
        </label>
      </div>

      <div className="nw-types" role="group" aria-label="Entity types shown">
        <span className="nw-label">Entity types</span>
        {presentGroups.map((g) => {
          const color = CATEGORIES.find((c) => c.group === g)!.color
          const on = !hiddenGroups.has(g)
          return (
            <label key={g} className={`nw-type${on ? '' : ' is-off'}`}>
              <input
                type="checkbox"
                checked={on}
                onChange={() =>
                  setHiddenGroups((prev) => {
                    const next = new Set(prev)
                    if (next.has(g)) next.delete(g)
                    else next.add(g)
                    return next
                  })
                }
              />
              <i style={{ background: color }} aria-hidden="true" />
              {g}
            </label>
          )
        })}
        <button type="button" className="st-btn" onClick={() => setHiddenGroups(new Set())} disabled={hiddenGroups.size === 0}>
          All
        </button>
        <button type="button" className="st-btn" onClick={() => setHiddenGroups(new Set(presentGroups.filter((g) => g !== 'Genes/proteins')))}>
          Genes only
        </button>
      </div>

      <div className="nw-types nw-known" role="group" aria-label="Known associations">
        <button
          type="button"
          className="st-btn"
          onClick={() => void runKnownCheck()}
          disabled={knownState.busy || full.edges.length === 0}
          title="Look up every link between unambiguous terms in STRING (gene–gene interactions), DISEASES and TISSUES (gene–disease, gene–tissue; curated and experimental evidence) and in JensenLab's knowledge channel (drug targets and indications)"
        >
          {knownState.busy ? 'Checking…' : known.size ? 'Check again' : 'Check known associations'}
        </button>
        <span className="st-sub">STRING · DISEASES · TISSUES</span>
        {knownState.busy && (
          <ProgressBar
            value={knownState.total && knownState.total > 1 ? (knownState.done ?? 0) / knownState.total : null}
            label="Checking the links in the databases"
            detail={knownState.total && knownState.total > 1 ? `Batch ${(knownState.done ?? 0) + 1} of ${knownState.total}` : 'Looking up the links…'}
          />
        )}
        {known.size > 0 && (
          <>
            <span className="nw-known-count is-known">{knownCounts.known} known</span>
            <span className="nw-known-count is-new">{knownCounts.novel} not in the databases (possibly new)</span>
            {knownCounts.unchecked > 0 && <span className="st-sub">{knownCounts.unchecked} not checkable</span>}
            <label className="st-control">
              Show{' '}
              <select value={knownFilter} onChange={(e) => setKnownFilter(e.target.value as 'all' | 'known' | 'new')}>
                <option value="all">all links</option>
                <option value="known">known only</option>
                <option value="new">not in the databases only</option>
              </select>
            </label>
          </>
        )}
        {knownState.error && <span className="notice notice-error">{knownState.error}</span>}
        {knownState.notes.map((n) => (
          <span key={n} className="st-sub">
            {n}
          </span>
        ))}
      </div>

      {level !== 'document' && relationCounts.size > 0 && (
        <div className="nw-types nw-relations-legend" role="group" aria-label="Relation types">
          <label className="nw-type">
            <input type="checkbox" checked={colorByRelation} onChange={(e) => setColorByRelation(e.target.checked)} />
            <span className="nw-label">Colour links by relation</span>
          </label>
          {[...RELATIONS.map((r) => r.type), 'none' as const]
            .filter((t) => relationCounts.has(t))
            .map((t) => {
              const on = !hiddenRelations.has(t)
              const def = t === 'none' ? null : RELATION_BY_TYPE[t]
              return (
                <label key={t} className={`nw-type${on ? '' : ' is-off'}`}>
                  <input
                    type="checkbox"
                    checked={on}
                    onChange={() =>
                      setHiddenRelations((prev) => {
                        const next = new Set(prev)
                        if (next.has(t)) next.delete(t)
                        else next.add(t)
                        return next
                      })
                    }
                  />
                  <i style={{ background: def ? def.color : P.baseline }} aria-hidden="true" />
                  {def ? def.verb : 'co-mentioned only'} <span className="st-sub">({relationCounts.get(t)})</span>
                </label>
              )
            })}
        </div>
      )}

      <p className="st-sub nw-summary">
        {fmt(net.nodes.length)} terms and {fmt(net.edges.length)} links
        {significance !== 'all' && <> (of {fmt(full.edges.length)}; FDR &lt; {significance})</>}
        {' '}over {fmt(full.totalUnits)} {level === 'document' ? 'documents/sheets' : `${level}s`}: terms are {LEVELS.find((l) => l.value === level)!.hint}. Scroll
        to zoom, drag the background to pan, drag a term to move it; click a term or a link for details.
      </p>

      <ViewerLinks
        network={exportNetwork(net.nodes, net.edges.map((e) => ({ ...e, weight: Number(value(e).toFixed(4)) || 1e-4 })))}
        name={`OnTheFly · ${scopeName} · ${LEVELS.find((l) => l.value === level)!.label.toLowerCase()} co-occurrence`}
        weightLabel={strength === 'dice' ? 'Dice coefficients' : strength === 'significance' ? '−log10 FDR' : strength === 'npmi' ? 'NPMI' : 'co-occurrence counts'}
      />

      <div className="nw-body">
        <div className="nw-canvas" ref={wrap}>
          <div className="nw-tools">
            <button type="button" className="st-btn" onClick={() => setView((v) => ({ ...v, k: Math.min(6, v.k * 1.25) }))} aria-label="Zoom in">
              +
            </button>
            <button type="button" className="st-btn" onClick={() => setView((v) => ({ ...v, k: Math.max(0.3, v.k / 1.25) }))} aria-label="Zoom out">
              −
            </button>
            <button type="button" className="st-btn" onClick={() => setView({ k: 1, x: 0, y: 0 })}>
              Fit
            </button>
            <button type="button" className="st-btn" onClick={() => setMoved(new Map())} disabled={moved.size === 0}>
              Reset layout
            </button>
            <ExportButton getSvg={() => svgRef.current} fileBase={fileBase} title="Co-occurrence network" disabled={net.nodes.length === 0} />
            <button type="button" className="st-btn" onClick={downloadCsv} disabled={net.edges.length === 0}>
              CSV
            </button>
          </div>
          {net.nodes.length === 0 ? (
            <p className="st-sub nw-empty">
              No two of these terms occur in the same {level === 'document' ? 'document' : level}
              {minWeight > 1 ? ` ${minWeight} or more times` : ''}. Try another unit, more terms or more entity types.
            </p>
          ) : (
            <svg
              ref={svgRef}
              className="nw-svg"
              width={width}
              height={HEIGHT}
              viewBox={`0 0 ${width} ${HEIGHT}`}
              role="img"
              aria-label={`Co-occurrence network of ${net.nodes.length} terms and ${net.edges.length} links`}
              onPointerDown={(e) => onPointerDown(e)}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
            >
              <rect width={width} height={HEIGHT} fill={P.surface} />
              <defs>
                {RELATIONS.filter((r) => r.directed).map((r) => (
                  <g key={r.type}>
                    <marker id={`nw-arrow-${r.type}`} viewBox="0 0 10 10" refX="22" refY="5" markerWidth="7" markerHeight="7" orient="auto">
                      <path d="M0,0 L10,5 L0,10 z" fill={r.color} />
                    </marker>
                    <marker id={`nw-arrow-start-${r.type}`} viewBox="0 0 10 10" refX="-12" refY="5" markerWidth="7" markerHeight="7" orient="auto">
                      <path d="M10,0 L0,5 L10,10 z" fill={r.color} />
                    </marker>
                  </g>
                ))}
              </defs>
              <g transform={`translate(${view.x} ${view.y}) scale(${view.k})`}>
                {net.edges.map((e) => {
                  const p = posOf(e.a)
                  const q = posOf(e.b)
                  const isFocus = focusEdge === e
                  const lit = !active || e.a === active || e.b === active
                  // While a term is being dragged its links are drawn straight; bundles follow when it is dropped.
                  const bundled = bundles?.get(e)
                  const stale = !!bundled && (moved.get(e.a) !== settled.get(e.a) || moved.get(e.b) !== settled.get(e.b))
                  const d = bundled && !stale ? smoothPath(bundled) : `M${p.x},${p.y} L${q.x},${q.y}`
                  const baseWidth = bundles ? 0.8 + 2.5 * (value(e) / maxValue) : 1 + 5 * (value(e) / maxValue)
                  return (
                    <path
                      key={`${e.a}|${e.b}`}
                      d={d}
                      fill="none"
                      stroke={isFocus ? P.select : colorByRelation && relationColor(e) ? relationColor(e)! : lit && active ? P.bar : bundles ? P.bar : P.baseline}
                      markerEnd={colorByRelation && e.main && e.main.direction === 'ab' && !bundled ? `url(#nw-arrow-${e.main.type})` : undefined}
                      markerStart={colorByRelation && e.main && e.main.direction === 'ba' && !bundled ? `url(#nw-arrow-start-${e.main.type})` : undefined}
                      strokeWidth={(isFocus ? baseWidth + 2 : baseWidth) / Math.sqrt(view.k)}
                      strokeOpacity={isFocus ? 1 : lit ? (bundles && !active ? 0.35 : 0.85) : 0.08}
                      strokeLinecap="round"
                      strokeDasharray={known.get(`${e.a}|${e.b}`)?.checked && !known.get(`${e.a}|${e.b}`)?.known ? '6 4' : undefined}
                      style={{ cursor: 'pointer' }}
                      onPointerDown={(ev) => ev.stopPropagation()}
                      onClick={(ev) => {
                        ev.stopPropagation()
                        setFocusEdge(e)
                        setFocusNode(null)
                      }}
                    >
                      <title>
                        {byId.get(e.a)!.name} — {byId.get(e.b)!.name}: {e.weight} co-occurrence{e.weight === 1 ? '' : 's'}, Dice {e.dice.toFixed(2)}
                      </title>
                    </path>
                  )
                })}
                {net.nodes.map((r) => {
                  const id = r.group.id
                  const p = posOf(id)
                  const key = rowKey(r)
                  const isSel = key !== null && selected.has(key)
                  const dim = !!active && active !== id && !near?.has(id)
                  const rad = radius(r)
                  return (
                    <g
                      key={id}
                      opacity={dim ? 0.2 : 1}
                      style={{ cursor: 'grab' }}
                      onPointerDown={(e) => onPointerDown(e as unknown as ReactPointerEvent<SVGSVGElement>, id)}
                      onMouseEnter={() => setHover(id)}
                      onMouseLeave={() => setHover(null)}
                    >
                      <circle
                        cx={p.x}
                        cy={p.y}
                        r={rad}
                        fill={colorOf(r)}
                        stroke={isSel ? P.select : focusNode === id ? P.ink : P.surface}
                        strokeWidth={(isSel || focusNode === id ? 3 : 1.5) / Math.sqrt(view.k)}
                      >
                        <title>
                          {r.name} ({r.categoryLabel}): {r.mentionCount} mentions, {degree(id)} links
                        </title>
                      </circle>
                      {showLabel(r) && (
                        <text
                          x={p.x}
                          y={p.y + rad + 11 / view.k}
                          textAnchor="middle"
                          fontSize={11 / view.k}
                          fill={P.ink}
                          stroke={P.surface}
                          strokeWidth={3 / view.k}
                          paintOrder="stroke"
                          style={{ pointerEvents: 'none' }}
                        >
                          {truncate(r.name, 20)}
                        </text>
                      )}
                    </g>
                  )
                })}
              </g>
            </svg>
          )}
        </div>

        <aside className="nw-panel" aria-live="polite">
          {/* A filter can remove the open link (or one of its terms) before the effect below closes it. */}
          {focusEdge && byId.has(focusEdge.a) && byId.has(focusEdge.b) ? (
            (() => {
              const ra = byId.get(focusEdge.a)!
              const rb = byId.get(focusEdge.b)!
              const keys = [rowKey(ra), rowKey(rb)].filter((k): k is string => k !== null)
              const allSelected = keys.length > 0 && keys.every((k) => selected.has(k))
              const groups = evidenceByDoc(focusEdge)
              const unitName = level === 'document' ? 'documents/sheets' : `${level}s`
              const firstMention = (() => {
                const u = focusEdge.evidence[0]?.unit
                return u ? marksIn(u, focusEdge)[0] : undefined
              })()
              return (
                <div className="nw-edge">
                  <div className="nw-edge-head">
                    <span className="nw-term nw-term-0">
                      <i style={{ background: colorOf(ra) }} aria-hidden="true" />
                      <span>
                        <strong>{ra.name}</strong>
                        <small>{ra.categoryLabel}</small>
                      </span>
                    </span>
                    <span className="nw-edge-link" aria-hidden="true">
                      ⟷
                    </span>
                    <span className="nw-term nw-term-1">
                      <i style={{ background: colorOf(rb) }} aria-hidden="true" />
                      <span>
                        <strong>{rb.name}</strong>
                        <small>{rb.categoryLabel}</small>
                      </span>
                    </span>
                    <button type="button" className="nw-close" aria-label="Close the link details" onClick={() => setFocusEdge(null)}>
                      ×
                    </button>
                  </div>

                  <dl className="nw-stats">
                    <div>
                      <dt>Together in</dt>
                      <dd>
                        {fmt(focusEdge.weight)} {unitName}
                      </dd>
                    </div>
                    <div>
                      <dt title="2 × together / (units of A + units of B): 1 means they always occur together">Dice</dt>
                      <dd>{focusEdge.dice.toFixed(2)}</dd>
                    </div>
                    <div>
                      <dt>{truncate(ra.name, 16)}</dt>
                      <dd>
                        {fmt(ra.mentionCount)} mentions · {fmt(degree(focusEdge.a))} links
                      </dd>
                    </div>
                    <div>
                      <dt>{truncate(rb.name, 16)}</dt>
                      <dd>
                        {fmt(rb.mentionCount)} mentions · {fmt(degree(focusEdge.b))} links
                      </dd>
                    </div>
                    <div>
                      <dt>Documents</dt>
                      <dd>{fmt(groups.length)}</dd>
                    </div>
                    <div>
                      <dt title="Units expected to hold both terms if they were independent">Expected by chance</dt>
                      <dd>{focusEdge.expected.toFixed(2)}</dd>
                    </div>
                    <div>
                      <dt title="Pointwise mutual information log2(observed/expected); normalised to −1…1">PMI (NPMI)</dt>
                      <dd>
                        {focusEdge.pmi.toFixed(2)} ({focusEdge.npmi.toFixed(2)})
                      </dd>
                    </div>
                    <div className={focusEdge.q < 0.05 ? 'is-significant' : ''}>
                      <dt title={`One-sided Fisher exact test over ${fmt(full.totalUnits)} ${unitName}; Benjamini–Hochberg FDR over ${fmt(full.tests)} pairs`}>
                        Fisher p · FDR q
                      </dt>
                      <dd>
                        {fmtP(focusEdge.p)} · {fmtP(focusEdge.q)} {focusEdge.q < 0.05 ? '✓ significant' : ''}
                      </dd>
                    </div>
                  </dl>

                  {(() => {
                    const k = known.get(`${focusEdge.a}|${focusEdge.b}`)
                    if (!k) return null
                    return (
                      <div className={`nw-known-box ${k.known ? 'is-known' : k.checked ? 'is-new' : ''}`}>
                        {k.known ? (
                          <>
                            <strong>Known association</strong>
                            <ul>
                              {k.sources.map((src, i) => (
                                <li key={i}>
                                  {src.url ? (
                                    <a href={src.url} target="_blank" rel="noopener noreferrer">
                                      {src.db}
                                    </a>
                                  ) : (
                                    src.db
                                  )}{' '}
                                  <span className="st-sub">
                                    {src.channel === 'interaction' ? 'interaction' : src.channel.toLowerCase()}
                                    {src.score != null ? ` · score ${Number(src.score).toFixed(src.db === 'STRING' ? 3 : 1)}` : ''}
                                    {src.evidence ? ` · ${src.evidence}` : ''}
                                  </span>
                                </li>
                              ))}
                            </ul>
                          </>
                        ) : k.checked ? (
                          <>
                            <strong>Not in STRING, DISEASES or TISSUES</strong>
                            <p className="st-sub">Found only in these documents: possibly a new association; check the evidence.</p>
                          </>
                        ) : (
                          <p className="st-sub">This pair of entity types is not covered by the databases checked.</p>
                        )}
                      </div>
                    )
                  })()}

                  {Object.keys(focusEdge.relations).length > 0 && (
                    <div className="nw-relations">
                      <h4>Relations stated</h4>
                      <ul>
                        {RELATIONS.filter((r) => focusEdge.relations[r.type]).map((r) => {
                          const c = focusEdge.relations[r.type]!
                          return (
                            <li key={r.type}>
                              <i style={{ background: r.color }} aria-hidden="true" />
                              {r.directed ? (
                                <>
                                  {c.ab > 0 && (
                                    <span>
                                      {ra.name} {r.verb} {rb.name} <b>{c.ab}×</b>
                                    </span>
                                  )}
                                  {c.ba > 0 && (
                                    <span>
                                      {rb.name} {r.verb} {ra.name} <b>{c.ba}×</b>
                                    </span>
                                  )}
                                  {c.none > 0 && (
                                    <span>
                                      {r.verb} <b>{c.none}×</b>
                                    </span>
                                  )}
                                </>
                              ) : (
                                <span>
                                  {ra.name} {r.verb} {rb.name} <b>{c.none + c.ab + c.ba}×</b>
                                </span>
                              )}
                              {c.negated > 0 && <span className="st-sub">· negated {c.negated}×</span>}
                            </li>
                          )
                        })}
                      </ul>
                      <p className="st-sub">From trigger words between the two terms in each sentence; check the evidence below.</p>
                    </div>
                  )}

                  <div className="nw-actions">
                    {keys.length > 0 && (
                      <button type="button" className="st-btn" onClick={() => onSelect(keys, !allSelected)}>
                        {allSelected ? 'Deselect both' : 'Select both'}
                      </button>
                    )}
                    {onFocusMention && firstMention && level !== 'document' && (
                      <button type="button" className="st-btn" onClick={() => onFocusMention(firstMention)}>
                        Show in the document
                      </button>
                    )}
                  </div>

                  <h4>
                    Evidence{' '}
                    <span className="st-sub">
                      ({focusEdge.weight > focusEdge.evidence.length ? `first ${focusEdge.evidence.length} of ${fmt(focusEdge.weight)}` : fmt(focusEdge.weight)} {unitName})
                    </span>
                  </h4>
                  {level === 'document' ? (
                    <ul className="nw-docs">
                      {groups.map((g) => (
                        <li key={g.docId}>{g.doc ? g.doc.info.name : g.docId}</li>
                      ))}
                    </ul>
                  ) : (
                    groups.map((g) => {
                      const open = expandedDocs.has(g.docId)
                      const shown = open ? g.units : g.units.slice(0, EVIDENCE_PER_DOC)
                      return (
                        <section key={g.docId} className="nw-evidence-doc">
                          <h5>
                            {g.doc ? g.doc.info.name : g.docId} <span className="st-sub">({g.units.length})</span>
                          </h5>
                          <ul className="nw-evidence">
                            {shown.map((ev, i) => (
                              <li key={i}>
                                <span className="nw-page">p. {ev.unit.page + 1}</span>
                                {ev.relation && (
                                  <span
                                    className={`nw-rel${ev.relation.negated ? ' is-negated' : ''}`}
                                    style={{ ['--rel' as string]: RELATION_BY_TYPE[ev.relation.type].color }}
                                    title={`Trigger: “${ev.relation.trigger}”`}
                                  >
                                    {describeRelation(ev.relation, ev.aFirst ? ra.name : rb.name, ev.aFirst ? rb.name : ra.name)}
                                  </span>
                                )}
                                {snippet(ev.unit, focusEdge)}
                              </li>
                            ))}
                          </ul>
                          {g.units.length > EVIDENCE_PER_DOC && (
                            <button
                              type="button"
                              className="nw-link"
                              onClick={() =>
                                setExpandedDocs((prev) => {
                                  const next = new Set(prev)
                                  if (open) next.delete(g.docId)
                                  else next.add(g.docId)
                                  return next
                                })
                              }
                            >
                              {open ? 'Show fewer' : `Show all ${g.units.length}`}
                            </button>
                          )}
                        </section>
                      )
                    })
                  )}
                </div>
              )
            })()
          ) : focusRow ? (
            <>
              <h3>
                <i className="nw-dot" style={{ background: colorOf(focusRow) }} aria-hidden="true" /> {focusRow.name}
              </h3>
              <p className="st-sub">
                {focusRow.categoryLabel} · {fmt(focusRow.mentionCount)} mentions · {fmt(degree(focusRow.group.id))} links
              </p>
              {focusKey && (
                <button type="button" className="st-btn" onClick={() => onSelect([focusKey], !selected.has(focusKey))}>
                  {selected.has(focusKey) ? 'Deselect' : 'Select'} {focusRow.name}
                </button>
              )}
              <h4>Strongest partners</h4>
              <ol className="nw-partners">
                {(adjacency.get(focusRow.group.id) ?? [])
                  .sort((x, y) => value(y.edge) - value(x.edge))
                  .slice(0, 20)
                  .map(({ other, edge }) => (
                    <li key={other}>
                      <button
                        type="button"
                        className="nw-link"
                        onClick={() => {
                          setFocusEdge(edge)
                          setFocusNode(null)
                        }}
                      >
                        {byId.get(other)?.name}
                      </button>{' '}
                      <span className="st-sub">
                        {edge.weight}× · q {fmtP(edge.q)}
                      </span>
                    </li>
                  ))}
              </ol>
            </>
          ) : (
            <>
              <h3>Details</h3>
              <p className="st-sub">Click a term to see its partners, or a link to read the sentences where both terms occur.</p>
              <h4>Strongest links</h4>
              <ol className="nw-partners">
                {[...net.edges]
                  .sort((x, y) => value(y) - value(x))
                  .slice(0, 12)
                  .map((e) => (
                    <li key={`${e.a}|${e.b}`}>
                      <button type="button" className="nw-link" onClick={() => setFocusEdge(e)}>
                        {byId.get(e.a)?.name} — {byId.get(e.b)?.name}
                      </button>{' '}
                      <span className="st-sub">
                        {e.weight}× · q {fmtP(e.q)}
                      </span>
                    </li>
                  ))}
              </ol>
            </>
          )}
        </aside>
      </div>
    </div>
  )
}
