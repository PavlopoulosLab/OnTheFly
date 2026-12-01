// How similar documents (or worksheets) are, based on the terms they contain. Pure functions.
// A document is a vector of entities (table rows: duplicates/synonyms merged) → mentions. Two measures:
//  - Jaccard: shared distinct terms / all distinct terms of the two (presence only);
//  - cosine: angle between the mention-count vectors (frequent terms weigh more).
import type { EntityRow } from '../tables/rows'

export type SimilarityMetric = 'jaccard' | 'cosine'

/** A compared unit: a document, or one worksheet of a workbook. */
export interface Unit {
  /** Unique key: docId, or docId + sheet's first page. */
  key: string
  /** "paper.pdf" or "book.xlsx › Sheet1". */
  name: string
  /** Entity (row group id) → mentions in this unit. */
  terms: Map<string, number>
}

/**
 * Units from the rows' per-document counts. `splitSheets`: one unit per worksheet; otherwise the sheets of a workbook
 * are added up into the workbook. `order` lists document ids in the order they are open.
 */
export function buildUnits(rows: EntityRow[], order: string[], splitSheets: boolean, docNames: Map<string, string>): Unit[] {
  const units = new Map<string, Unit>()
  for (const r of rows) {
    for (const d of r.docCounts) {
      const key = splitSheets && d.section ? `${d.docId}\u0000${d.section.firstPage}` : d.docId
      let u = units.get(key)
      if (!u) {
        u = { key, name: splitSheets ? d.name : docNames.get(d.docId) ?? d.name, terms: new Map() }
        units.set(key, u)
      }
      u.terms.set(r.group.id, (u.terms.get(r.group.id) ?? 0) + d.count)
    }
  }
  const rank = new Map(order.map((id, i) => [id, i]))
  const firstPage = (k: string) => Number(k.split('\u0000')[1] ?? -1)
  return [...units.values()].sort((a, b) => {
    const da = a.key.split('\u0000')[0]
    const db = b.key.split('\u0000')[0]
    return (rank.get(da) ?? 1e9) - (rank.get(db) ?? 1e9) || firstPage(a.key) - firstPage(b.key)
  })
}

export function similarity(a: Map<string, number>, b: Map<string, number>, metric: SimilarityMetric): number {
  if (a.size === 0 || b.size === 0) return 0
  if (metric === 'jaccard') {
    let shared = 0
    for (const k of a.keys()) if (b.has(k)) shared++
    return shared / (a.size + b.size - shared)
  }
  let dot = 0
  let na = 0
  let nb = 0
  for (const [k, v] of a) {
    na += v * v
    const w = b.get(k)
    if (w) dot += v * w
  }
  for (const v of b.values()) nb += v * v
  return dot / Math.sqrt(na * nb)
}

/** Entities two units share, most mentioned (in the less frequent of the two) first. */
export function sharedTerms(a: Unit, b: Unit): string[] {
  const out: [string, number][] = []
  for (const [k, v] of a.terms) {
    const w = b.terms.get(k)
    if (w) out.push([k, Math.min(v, w)])
  }
  return out.sort((x, y) => y[1] - x[1]).map(([k]) => k)
}

export interface SimilarityMatrix {
  units: Unit[]
  /** values[i][j] in [0, 1]; 1 on the diagonal for units with terms. */
  values: number[][]
  /** shared[i][j]: number of shared distinct terms. */
  shared: number[][]
}

export function similarityMatrix(units: Unit[], metric: SimilarityMetric): SimilarityMatrix {
  const n = units.length
  const values = units.map(() => new Array<number>(n).fill(0))
  const shared = units.map(() => new Array<number>(n).fill(0))
  for (let i = 0; i < n; i++) {
    values[i][i] = units[i].terms.size ? 1 : 0
    shared[i][i] = units[i].terms.size
    for (let j = i + 1; j < n; j++) {
      const v = similarity(units[i].terms, units[j].terms, metric)
      let s = 0
      for (const k of units[i].terms.keys()) if (units[j].terms.has(k)) s++
      values[i][j] = values[j][i] = v
      shared[i][j] = shared[j][i] = s
    }
  }
  return { units, values, shared }
}

/**
 * Leaf order of an average-linkage hierarchical clustering (distance = 1 − similarity), so that similar units sit
 * next to each other. Deterministic: ties are broken by the original order.
 */
export function clusterOrder(values: number[][]): number[] {
  const n = values.length
  if (n <= 2) return values.map((_, i) => i)
  let clusters: number[][] = values.map((_, i) => [i])
  const dist = (a: number[], b: number[]) => {
    let s = 0
    for (const i of a) for (const j of b) s += 1 - values[i][j]
    return s / (a.length * b.length)
  }
  while (clusters.length > 1) {
    let best = [0, 1]
    let bestD = Infinity
    for (let i = 0; i < clusters.length; i++)
      for (let j = i + 1; j < clusters.length; j++) {
        const d = dist(clusters[i], clusters[j])
        if (d < bestD - 1e-12) {
          bestD = d
          best = [i, j]
        }
      }
    const [i, j] = best
    // Join so that the closest ends of the two leaf lists touch.
    const a = clusters[i]
    const b = clusters[j]
    const options = [
      [...a, ...b],
      [...a, ...[...b].reverse()],
      [...[...a].reverse(), ...b],
    ]
    const score = (o: number[]) => 1 - values[o[a.length - 1]][o[a.length]]
    const joined = options.reduce((x, y) => (score(y) < score(x) - 1e-12 ? y : x))
    clusters = clusters.filter((_, k) => k !== i && k !== j)
    clusters.splice(i, 0, joined)
  }
  return clusters[0]
}

/** Reorder a matrix (units, values and shared counts) by `order`. */
export function reorder(m: SimilarityMatrix, order: number[]): SimilarityMatrix {
  return {
    units: order.map((i) => m.units[i]),
    values: order.map((i) => order.map((j) => m.values[i][j])),
    shared: order.map((i) => order.map((j) => m.shared[i][j])),
  }
}
