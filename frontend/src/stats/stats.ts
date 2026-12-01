// Statistics of the extracted terms (pure functions). They work on the same rows as the entity table
// (tables/rows.ts), so the charts and the table always agree: one row = one distinct entity (duplicates
// merged), ambiguous matches = one row per candidate set.
import { CATEGORIES } from '../categories'
import type { EntityRow } from '../tables/rows'
import { CATEGORY_GROUPS, rowInTab, type CategoryGroup, type TabId } from '../tables/tabs'
import type { RefKey } from '../types'

export type Measure = 'mentions' | 'documents'

export interface Summary {
  /** Distinct entities (table rows). */
  entities: number
  /** Highlighted matches in the text. */
  mentions: number
  /** Distinct genes/proteins (unambiguous gene rows). */
  genes: number
  /** Rows whose text matched several entities. */
  ambiguous: number
  /** Entities mentioned more than once. */
  repeated: number
  /** Documents or sheets that contain at least one entity. */
  targets: number
}

export function summarise(rows: EntityRow[]): Summary {
  const targets = new Set<string>()
  let mentions = 0
  let genes = 0
  let ambiguous = 0
  let repeated = 0
  for (const r of rows) {
    mentions += r.mentionCount
    if (r.group.ambiguous) ambiguous++
    else if (r.group.candidates[0].type > 0) genes++
    if (r.mentionCount > 1) repeated++
    for (const d of r.docCounts) targets.add(d.name)
  }
  return { entities: rows.length, mentions, genes, ambiguous, repeated, targets: targets.size }
}

export interface GroupStat {
  group: CategoryGroup
  /** Highlight colour of the group (legend swatch, as in the document). */
  color: string
  entities: number
  mentions: number
}

/** Distinct entities and mentions per category group, largest first (ties in CATEGORIES order). */
export function perGroup(rows: EntityRow[]): GroupStat[] {
  const out = CATEGORY_GROUPS.map((group) => {
    const inGroup = rows.filter((r) => rowInTab(r, group))
    return {
      group,
      color: CATEGORIES.find((c) => c.group === group)!.color,
      entities: inGroup.length,
      mentions: inGroup.reduce((n, r) => n + r.mentionCount, 0),
    }
  }).filter((g) => g.entities > 0)
  return out.sort((a, b) => b.entities - a.entities || CATEGORY_GROUPS.indexOf(a.group) - CATEGORY_GROUPS.indexOf(b.group))
}

/** Number of documents (or sheets) a row occurs in. */
export const documentCount = (r: EntityRow) => r.docCounts.length

export const valueOf = (r: EntityRow, measure: Measure) => (measure === 'mentions' ? r.mentionCount : documentCount(r))

/** The `n` most frequent rows of a tab, by mentions or by number of documents; ties by mentions, then name. */
export function topTerms(rows: EntityRow[], tab: TabId, n: number, measure: Measure): EntityRow[] {
  return rows
    .filter((r) => rowInTab(r, tab))
    .sort(
      (a, b) =>
        valueOf(b, measure) - valueOf(a, measure) ||
        b.mentionCount - a.mentionCount ||
        a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }),
    )
    .slice(0, n)
}

export interface Matrix {
  /** Column names: "file.pdf" or "file.xlsx › Sheet1", in the order the documents are open. */
  targets: string[]
  rows: EntityRow[]
  /** counts[i][j]: mentions of rows[i] in targets[j]. */
  counts: number[][]
  max: number
}

/** Mentions of the given rows in every document/sheet: the data of the documents × terms heatmap. */
export function termTargetMatrix(rows: EntityRow[], targetOrder: string[]): Matrix {
  const present = new Set(rows.flatMap((r) => r.docCounts.map((d) => d.name)))
  const targets = targetOrder.filter((t) => present.has(t))
  const index = new Map(targets.map((t, i) => [t, i]))
  let max = 0
  const counts = rows.map((r) => {
    const line = targets.map(() => 0)
    for (const d of r.docCounts) {
      const j = index.get(d.name)
      if (j !== undefined) {
        line[j] += d.count
        max = Math.max(max, line[j])
      }
    }
    return line
  })
  return { targets, rows, counts, max }
}

/** Selection key of a row, or null for ambiguous rows (their candidates are chosen in the table). */
export function rowKey(r: EntityRow): RefKey | null {
  return r.group.ambiguous ? null : r.group.id
}

/**
 * Index into a sequential ramp for a value in [0, max]: 0 for the smallest non-zero values, ramp.length-1 for max.
 * Square-root scaling keeps a few very frequent terms from washing out the rest.
 */
export function rampIndex(value: number, max: number, steps: number): number {
  if (max <= 0 || value <= 0) return 0
  return Math.min(steps - 1, Math.round(Math.sqrt(value / max) * (steps - 1)))
}

/** CSV of a chart's data. */
export function statsCsv(header: string[], lines: (string | number)[][]): string {
  const cell = (v: string | number) => {
    const s = String(v)
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  return [header, ...lines].map((l) => l.map(cell).join(',')).join('\r\n') + '\r\n'
}
