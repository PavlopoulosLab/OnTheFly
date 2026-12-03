// Co-occurrence networks: two terms are linked when they occur in the same unit of text. The unit is a
// sentence (in tables: a row), a paragraph, or a whole document/sheet (as in abstract-based text mining, where
// each abstract is one unit). A link's weight is the number of units holding both terms; its Dice coefficient
// (2·both / (units of A + units of B)) corrects for how frequent each term is.
import type { EntityRow } from '../tables/rows'
import type { LoadedDocument } from '../types'

export type CoLevel = 'sentence' | 'paragraph' | 'document'

export interface Unit {
  docId: string
  page: number
  start: number
  end: number
}

export interface CoEdge {
  a: string
  b: string
  /** Units mentioning both. */
  weight: number
  /** 2·weight / (units of a + units of b), in [0, 1]. */
  dice: number
  /** Units mentioning both (for the evidence list; at most MAX_EVIDENCE). */
  evidence: Unit[]
}

export interface CoNetwork {
  nodes: EntityRow[]
  edges: CoEdge[]
  /** Units each node occurs in. */
  unitCount: Map<string, number>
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
  const i = sections.findIndex((s) => page >= s.firstPage && page <= s.lastPage)
  return i
}

/**
 * The co-occurrence network of the `maxNodes` most mentioned rows, keeping links found in at least
 * `minWeight` units. Nodes without a kept link are left out.
 */
export function coOccurrence(
  rows: EntityRow[],
  docs: LoadedDocument[],
  level: CoLevel,
  maxNodes: number,
  minWeight: number,
): CoNetwork {
  const top = [...rows].sort((a, b) => b.mentionCount - a.mentionCount || a.name.localeCompare(b.name)).slice(0, maxNodes)
  const docById = new Map(docs.map((d) => [d.info.id, d]))
  const spansCache = new Map<string, [number, number][]>()
  const units = new Map<string, { unit: Unit; ids: Set<string> }>()
  for (const row of top) {
    for (const m of row.group.mentions) {
      const doc = docById.get(m.docId)
      const text = doc?.pageTexts?.[m.page]
      if (!doc || text === undefined) continue
      let uid: string
      let unit: Unit
      if (level === 'document') {
        const sheet = sheetOf(doc, m.page)
        uid = `${m.docId}|${sheet}`
        unit = { docId: m.docId, page: m.page, start: 0, end: 0 }
      } else {
        const pageKey = `${level}|${m.docId}|${m.page}`
        let spans = spansCache.get(pageKey)
        if (!spans) {
          spans = level === 'paragraph' ? paragraphSpans(text) : sentenceSpans(text, doc.info.sourceFormat === 'table')
          spansCache.set(pageKey, spans)
        }
        const i = spanIndex(spans, m.start)
        uid = `${m.docId}|${m.page}|${i}`
        unit = { docId: m.docId, page: m.page, start: spans[i][0], end: spans[i][1] }
      }
      let entry = units.get(uid)
      if (!entry) units.set(uid, (entry = { unit, ids: new Set() }))
      entry.ids.add(row.group.id)
    }
  }
  const unitCount = new Map<string, number>()
  const pairs = new Map<string, { weight: number; evidence: Unit[] }>()
  for (const { unit, ids } of units.values()) {
    const list = [...ids].sort()
    for (const id of list) unitCount.set(id, (unitCount.get(id) ?? 0) + 1)
    for (let i = 0; i < list.length; i++)
      for (let j = i + 1; j < list.length; j++) {
        const k = `${list[i]}\u0000${list[j]}`
        let p = pairs.get(k)
        if (!p) pairs.set(k, (p = { weight: 0, evidence: [] }))
        p.weight++
        if (p.evidence.length < MAX_EVIDENCE) p.evidence.push(unit)
      }
  }
  const edges: CoEdge[] = []
  for (const [k, p] of pairs) {
    if (p.weight < minWeight) continue
    const [a, b] = k.split('\u0000')
    const dice = (2 * p.weight) / ((unitCount.get(a) ?? 1) + (unitCount.get(b) ?? 1))
    edges.push({ a, b, weight: p.weight, dice, evidence: p.evidence })
  }
  edges.sort((x, y) => y.weight - x.weight || y.dice - x.dice || x.a.localeCompare(y.a) || x.b.localeCompare(y.b))
  const linked = new Set(edges.flatMap((e) => [e.a, e.b]))
  return { nodes: top.filter((r) => linked.has(r.group.id)), edges, unitCount }
}

/** Kept for the Statistics card's API: sentence-level network. */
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
