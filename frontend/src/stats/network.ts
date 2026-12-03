// Co-occurrence networks: two terms are linked when they occur in the same unit of text. The unit is a
// sentence (in tables: a row), a paragraph, or a whole document/sheet (as in abstract-based text mining, where
// each abstract is one unit). A link's weight is the number of units holding both terms; its Dice coefficient
// (2·both / (units of A + units of B)) corrects for how frequent each term is.
import type { EntityRow } from '../tables/rows'
import type { DocumentSection, LoadedDocument } from '../types'
import { classifyBetween, RELATIONS, type RelationHit, type RelationType } from './relations'

export type CoLevel = 'sentence' | 'paragraph' | 'document'

export interface Unit {
  docId: string
  page: number
  start: number
  end: number
}

/** One unit holding both terms of a link, with the relation stated in it (sentence and paragraph levels). */
export interface Evidence {
  unit: Unit
  relation: RelationHit | null
  /** Whether the link's first term (a) is named before its second (b) in this unit. */
  aFirst: boolean
}

/** Relation counts of a link: per type, statements a → b, b → a and undirected. */
export type RelationCounts = Partial<Record<RelationType, { ab: number; ba: number; none: number; negated: number }>>

export interface CoEdge {
  a: string
  b: string
  /** Units mentioning both. */
  weight: number
  /** 2·weight / (units of a + units of b), in [0, 1]. */
  dice: number
  /** Expected units with both if the two terms were independent: units(a)·units(b)/N. */
  expected: number
  /** One-sided Fisher exact test (hypergeometric) for co-occurring more often than by chance. */
  p: number
  /** Benjamini–Hochberg FDR over every pair of the network's terms that co-occurs at least once. */
  q: number
  /** Pointwise mutual information, log2(observed / expected). */
  pmi: number
  /** PMI normalised to [-1, 1]. */
  npmi: number
  /** Units mentioning both (for the evidence list; at most MAX_EVIDENCE). */
  evidence: Evidence[]
  relations: RelationCounts
  /** The relation stated most often, if any, and its direction. */
  main: { type: RelationType; direction: 'ab' | 'ba' | 'none'; count: number } | null
}

export interface CoNetwork {
  nodes: EntityRow[]
  edges: CoEdge[]
  /** Units each node occurs in. */
  unitCount: Map<string, number>
  /** Units (sentences, paragraphs or documents/sheets) in scope: the N of the tests. */
  totalUnits: number
  /** Pairs tested (for the FDR). */
  tests: number
}

/** The part of the documents a network covers: some documents (null: all), and optionally one sheet. */
export interface CoScope {
  docIds: ReadonlySet<string> | null
  section: DocumentSection | null
}

export const MAX_EVIDENCE = 25

/** [start, end) of the sentences of a page: split after . ! ? before whitespace and an upper-case letter, digit or bracket, and at blank lines. */
export function sentenceSpans(text: string, byLine = false): [number, number][] {
  return splitSpans(text, byLine ? /\n+/g : /(?<=[.!?])\s+(?=[A-Z0-9(\[«"“])|\n\s*\n/g)
}

/** Paragraphs of a page: split at blank lines and at line ends after . ! ? or : (pdf.js ends every line with \n). */
export function paragraphSpans(text: string): [number, number][] {
  return splitSpans(text, /\n\s*\n|(?<=[.!?:])[ \t]*\n/g)
}

function splitSpans(text: string, boundary: RegExp): [number, number][] {
  const spans: [number, number][] = []
  let start = 0
  for (const m of text.matchAll(boundary)) {
    spans.push([start, m.index!])
    start = m.index! + m[0].length
  }
  spans.push([start, text.length])
  return spans.filter(([s, e]) => e > s)
}

/** Index of the span containing `pos` (binary search). */
function spanIndex(spans: [number, number][], pos: number): number {
  let lo = 0
  let hi = spans.length - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (spans[mid][0] <= pos) lo = mid
    else hi = mid - 1
  }
  return lo
}

/** Sheet index of a page, for document-level units of workbooks (each sheet is a unit). */
function sheetOf(doc: LoadedDocument, page: number): number {
  const sections = doc.info.sections ?? []
  return sections.findIndex((s) => page >= s.firstPage && page <= s.lastPage)
}

function spansOf(doc: LoadedDocument, text: string, level: CoLevel): [number, number][] {
  return level === 'paragraph' ? paragraphSpans(text) : sentenceSpans(text, doc.info.sourceFormat === 'table')
}

/** Units in scope: every sentence/paragraph of the pages in scope, or every document/sheet. */
export function countUnits(docs: LoadedDocument[], level: CoLevel, scope: CoScope): number {
  let n = 0
  for (const doc of docs) {
    if (!doc.pageTexts || !doc.annotation) continue
    if (scope.docIds && !scope.docIds.has(doc.info.id)) continue
    const first = scope.section?.firstPage ?? 0
    const last = scope.section?.lastPage ?? doc.pageTexts.length - 1
    if (level === 'document') {
      const sheets = doc.info.sections ?? []
      n += scope.section ? 1 : Math.max(1, sheets.length)
      continue
    }
    for (let p = first; p <= last && p < doc.pageTexts.length; p++) n += spansOf(doc, doc.pageTexts[p], level).length
  }
  return n
}

// ------------------------------------------------------------------ statistics

const logFact: number[] = [0]
function logFactorial(n: number): number {
  for (let i = logFact.length; i <= n; i++) logFact[i] = logFact[i - 1] + Math.log(i)
  return logFact[n]
}
const logChoose = (n: number, k: number) => logFactorial(n) - logFactorial(k) - logFactorial(n - k)

/**
 * One-sided Fisher exact test (hypergeometric upper tail): the probability of at least `k` units with both
 * terms among `n` units, when `a` units have the first term and `b` the second.
 */
export function fisherUpper(k: number, a: number, b: number, n: number): number {
  if (k <= 0) return 1
  const hi = Math.min(a, b)
  if (k > hi || a > n || b > n) return k > hi ? 0 : 1
  const denom = logChoose(n, b)
  let sum = 0
  for (let x = k; x <= hi; x++) {
    if (b - x > n - a) continue
    sum += Math.exp(logChoose(a, x) + logChoose(n - a, b - x) - denom)
  }
  return Math.min(1, Math.max(0, sum))
}

/**
 * Benjamini–Hochberg q-values, in the order of `p`. `family` is the number of tests (at least p.length): tests left
 * out of `p` must have p = 1 (e.g. pairs of terms that never occur together), so they only enlarge m.
 */
export function benjaminiHochberg(p: number[], family = p.length): number[] {
  const m = Math.max(family, p.length)
  const order = p.map((v, i) => [v, i] as const).sort((x, y) => x[0] - y[0])
  const q = new Array<number>(p.length)
  let min = 1
  // Ranks beyond p.length hold the left-out tests (p = 1, q = 1); they cannot lower the minimum.
  for (let r = p.length - 1; r >= 0; r--) {
    const [v, i] = order[r]
    min = Math.min(min, (v * m) / (r + 1))
    q[i] = min
  }
  return q
}

/**
 * The co-occurrence network of the `maxNodes` most mentioned rows, keeping links found in at least `minWeight`
 * units, with significance (Fisher exact test, FDR, PMI) and the relations stated in the sentences.
 * Nodes without a kept link are left out.
 */
export function coOccurrence(
  rows: EntityRow[],
  docs: LoadedDocument[],
  level: CoLevel,
  maxNodes: number,
  minWeight: number,
  scope: CoScope = { docIds: null, section: null },
): CoNetwork {
  const top = [...rows].sort((a, b) => b.mentionCount - a.mentionCount || a.name.localeCompare(b.name)).slice(0, maxNodes)
  const docById = new Map(docs.map((d) => [d.info.id, d]))
  const spansCache = new Map<string, [number, number][]>()
  // unit id -> the unit and, per term, the [start, end) of its mentions in it
  const units = new Map<string, { unit: Unit; spans: Map<string, [number, number][]> }>()
  for (const row of top) {
    for (const m of row.group.mentions) {
      const doc = docById.get(m.docId)
      const text = doc?.pageTexts?.[m.page]
      if (!doc || text === undefined) continue
      let uid: string
      let unit: Unit
      if (level === 'document') {
        uid = `${m.docId}|${sheetOf(doc, m.page)}`
        unit = { docId: m.docId, page: m.page, start: 0, end: 0 }
      } else {
        const pageKey = `${level}|${m.docId}|${m.page}`
        let spans = spansCache.get(pageKey)
        if (!spans) spansCache.set(pageKey, (spans = spansOf(doc, text, level)))
        const i = spanIndex(spans, m.start)
        uid = `${m.docId}|${m.page}|${i}`
        unit = { docId: m.docId, page: m.page, start: spans[i][0], end: spans[i][1] }
      }
      let entry = units.get(uid)
      if (!entry) units.set(uid, (entry = { unit, spans: new Map() }))
      const list = entry.spans.get(row.group.id)
      if (list) list.push([m.start, m.end])
      else entry.spans.set(row.group.id, [[m.start, m.end]])
    }
  }
  const unitCount = new Map<string, number>()
  type Pair = { weight: number; evidence: Evidence[]; relations: RelationCounts }
  const pairs = new Map<string, Pair>()
  for (const { unit, spans } of units.values()) {
    const ids = [...spans.keys()].sort()
    for (const id of ids) unitCount.set(id, (unitCount.get(id) ?? 0) + 1)
    const text = level === 'document' ? '' : docById.get(unit.docId)?.pageTexts?.[unit.page] ?? ''
    for (let i = 0; i < ids.length; i++)
      for (let j = i + 1; j < ids.length; j++) {
        const k = `${ids[i]}\u0000${ids[j]}`
        let p = pairs.get(k)
        if (!p) pairs.set(k, (p = { weight: 0, evidence: [], relations: {} }))
        p.weight++
        // The closest mentions of the two terms, and what the text between them says.
        let relation: RelationHit | null = null
        let aFirst = true
        if (level !== 'document') {
          let best: { gap: number; from: number; to: number; aFirst: boolean } | null = null
          for (const [as, ae] of spans.get(ids[i])!)
            for (const [bs, be] of spans.get(ids[j])!) {
              const first = as <= bs
              const from = first ? ae : be
              const to = first ? bs : as
              const gap = to - from
              if (gap >= 0 && (!best || gap < best.gap)) best = { gap, from, to, aFirst: first }
            }
          if (best) {
            aFirst = best.aFirst
            relation = classifyBetween(text.slice(best.from, best.to), text.slice(best.to, Math.min(unit.end, best.to + 40)))
            if (relation) {
              const c = (p.relations[relation.type] ??= { ab: 0, ba: 0, none: 0, negated: 0 })
              if (relation.negated) c.negated++
              else if (relation.direction === 'none') c.none++
              else if ((relation.direction === 'forward') === aFirst) c.ab++
              else c.ba++
            }
          }
        }
        if (p.evidence.length < MAX_EVIDENCE) p.evidence.push({ unit, relation, aFirst })
      }
  }
  const totalUnits = Math.max(countUnits(docs, level, scope), units.size)
  // Significance of the pairs that co-occur. The FDR family is every pair of the terms tested, also those that never
  // occur together (p = 1): leaving them out would select tests by their outcome and make the q-values too small.
  const keys = [...pairs.keys()]
  const family = (unitCount.size * (unitCount.size - 1)) / 2
  const pValues = keys.map((k) => {
    const [a, b] = k.split('\u0000')
    return fisherUpper(pairs.get(k)!.weight, unitCount.get(a) ?? 0, unitCount.get(b) ?? 0, totalUnits)
  })
  const qValues = benjaminiHochberg(pValues, family)
  const edges: CoEdge[] = []
  keys.forEach((k, idx) => {
    const p = pairs.get(k)!
    if (p.weight < minWeight) return
    const [a, b] = k.split('\u0000')
    const na = unitCount.get(a) ?? 1
    const nb = unitCount.get(b) ?? 1
    const expected = (na * nb) / Math.max(1, totalUnits)
    const pmi = Math.log2(p.weight / Math.max(1e-12, expected))
    const pj = p.weight / Math.max(1, totalUnits)
    const npmi = pj >= 1 ? 1 : pmi / -Math.log2(pj)
    edges.push({
      a,
      b,
      weight: p.weight,
      dice: (2 * p.weight) / (na + nb),
      expected,
      p: pValues[idx],
      q: qValues[idx],
      pmi,
      npmi,
      evidence: p.evidence,
      relations: p.relations,
      main: mainRelation(p.relations),
    })
  })
  edges.sort((x, y) => y.weight - x.weight || x.q - y.q || x.a.localeCompare(y.a) || x.b.localeCompare(y.b))
  const linked = new Set(edges.flatMap((e) => [e.a, e.b]))
  return { nodes: top.filter((r) => linked.has(r.group.id)), edges, unitCount, totalUnits, tests: Math.max(family, keys.length) }
}

/** The relation type stated most often (ties: the order of RELATIONS), with its prevailing direction. */
export function mainRelation(rel: RelationCounts): CoEdge['main'] {
  let best: CoEdge['main'] = null
  for (const def of RELATIONS) {
    const c = rel[def.type]
    if (!c) continue
    const count = c.ab + c.ba + c.none
    if (count === 0 || (best && count <= best.count)) continue
    const direction = !def.directed ? 'none' : c.ab >= 2 * c.ba && c.ab > 0 ? 'ab' : c.ba >= 2 * c.ab && c.ba > 0 ? 'ba' : 'none'
    best = { type: def.type, direction, count }
  }
  return best
}

/** Kept for compatibility: sentence-level network. */
export function coMentionNetwork(rows: EntityRow[], docs: LoadedDocument[], maxNodes: number, minWeight: number): CoNetwork {
  return coOccurrence(rows, docs, 'sentence', maxNodes, minWeight)
}

export interface Point {
  x: number
  y: number
}

/**
 * Force-directed layout (Fruchterman–Reingold) in a width × height box; deterministic (nodes start on a circle
 * in the given order). `groupOf` (optional) pulls nodes of the same group towards a common centre.
 */
export function forceLayout(
  ids: string[],
  edges: { a: string; b: string; weight: number }[],
  width: number,
  height: number,
  iterations = 300,
  groupOf?: (id: string) => string,
): Map<string, Point> {
  const n = ids.length
  const pos = new Map<string, Point>()
  if (n === 0) return pos
  const cx = width / 2
  const cy = height / 2
  if (n === 1) return new Map([[ids[0], { x: cx, y: cy }]])
  const r0 = Math.min(width, height) * 0.38
  // Group centres on a circle (grouped layout); nodes start near their group's centre.
  const groups = groupOf ? [...new Set(ids.map(groupOf))] : []
  const centre = new Map(
    groups.map((g, i) => {
      const a = (2 * Math.PI * i) / groups.length - Math.PI / 2
      return [g, { x: cx + r0 * 0.8 * Math.cos(a), y: cy + r0 * 0.8 * Math.sin(a) }]
    }),
  )
  ids.forEach((id, i) => {
    const a = (2 * Math.PI * i) / n
    const c = groupOf && groups.length > 1 ? centre.get(groupOf(id))! : { x: cx, y: cy }
    const r = groupOf && groups.length > 1 ? r0 * 0.25 : r0
    pos.set(id, { x: c.x + r * Math.cos(a), y: c.y + r * Math.sin(a) })
  })
  const grouped = !!groupOf && groups.length > 1
  const k = Math.sqrt((width * height) / n) * (grouped ? 0.62 : 0.75)
  const maxW = Math.max(1, ...edges.map((e) => e.weight))
  let t = Math.min(width, height) / 8
  const pad = 30
  for (let it = 0; it < iterations; it++) {
    const disp = new Map(ids.map((id) => [id, { x: 0, y: 0 }]))
    for (let i = 0; i < n; i++)
      for (let j = i + 1; j < n; j++) {
        const p = pos.get(ids[i])!
        const q = pos.get(ids[j])!
        let dx = p.x - q.x
        let dy = p.y - q.y
        let d = Math.hypot(dx, dy)
        if (d < 0.01) {
          dx = 0.01 * (i - j)
          dy = 0.01
          d = Math.hypot(dx, dy)
        }
        const f = (k * k) / d
        const di = disp.get(ids[i])!
        const dj = disp.get(ids[j])!
        di.x += (dx / d) * f
        di.y += (dy / d) * f
        dj.x -= (dx / d) * f
        dj.y -= (dy / d) * f
      }
    for (const e of edges) {
      const p = pos.get(e.a)
      const q = pos.get(e.b)
      if (!p || !q) continue
      const dx = p.x - q.x
      const dy = p.y - q.y
      const d = Math.max(0.01, Math.hypot(dx, dy))
      // In the grouped layout, links between groups pull weakly, so that each group stays together.
      const across = grouped && groupOf!(e.a) !== groupOf!(e.b) ? 0.12 : 1
      const f = ((d * d) / k) * (0.5 + 0.5 * (e.weight / maxW)) * across
      const dp = disp.get(e.a)!
      const dq = disp.get(e.b)!
      dp.x -= (dx / d) * f
      dp.y -= (dy / d) * f
      dq.x += (dx / d) * f
      dq.y += (dy / d) * f
    }
    for (const id of ids) {
      const p = pos.get(id)!
      const d = disp.get(id)!
      const c = groupOf && groups.length > 1 ? centre.get(groupOf(id))! : { x: cx, y: cy }
      const pull = grouped ? 0.2 : 0.02
      d.x += (c.x - p.x) * pull * k
      d.y += (c.y - p.y) * pull * k
      const len = Math.max(0.01, Math.hypot(d.x, d.y))
      p.x = Math.min(width - pad, Math.max(pad, p.x + (d.x / len) * Math.min(len, t)))
      p.y = Math.min(height - pad, Math.max(pad, p.y + (d.y / len) * Math.min(len, t)))
    }
    t *= 0.985
  }
  return pos
}

/** Nodes on one circle, in the given order (e.g. sorted by type, then mentions). */
export function circleLayout(ids: string[], width: number, height: number): Map<string, Point> {
  const r = Math.min(width, height) / 2 - 50
  return new Map(
    ids.map((id, i) => {
      const a = (2 * Math.PI * i) / Math.max(1, ids.length) - Math.PI / 2
      return [id, { x: width / 2 + r * Math.cos(a), y: height / 2 + r * Math.sin(a) }]
    }),
  )
}

/** Concentric rings: the best-connected nodes in the middle, then rings of decreasing degree. */
export function concentricLayout(ids: string[], degree: (id: string) => number, width: number, height: number): Map<string, Point> {
  const sorted = [...ids].sort((a, b) => degree(b) - degree(a))
  const out = new Map<string, Point>()
  const cx = width / 2
  const cy = height / 2
  const maxR = Math.min(width, height) / 2 - 45
  let placed = 0
  let ring = 0
  while (placed < sorted.length) {
    const cap = ring === 0 ? 1 : ring * 7
    const slice = sorted.slice(placed, placed + cap)
    const r = ring === 0 ? 0 : Math.min(maxR, ring * 70)
    slice.forEach((id, i) => {
      const a = (2 * Math.PI * i) / slice.length - Math.PI / 2 + ring * 0.3
      out.set(id, { x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) })
    })
    placed += slice.length
    ring++
  }
  // Squeeze the rings into the box when there are many.
  const maxUsed = Math.max(1, ...[...out.values()].map((p) => Math.hypot(p.x - cx, p.y - cy)))
  if (maxUsed > maxR) for (const p of out.values()) Object.assign(p, { x: cx + ((p.x - cx) * maxR) / maxUsed, y: cy + ((p.y - cy) * maxR) / maxUsed })
  return out
}
