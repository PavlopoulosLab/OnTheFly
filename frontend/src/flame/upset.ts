// Intersections of the documents' gene sets for the UpSet plot of the Flame lists page. Each set is one
// document or sheet (a FlameTarget). A column of the plot is a combination of sets:
//   'exact'   – genes found in exactly these documents/sheets and in no other (the columns partition the genes);
//   'atLeast' – genes found in all of these documents/sheets, whatever else they occur in.
// Columns are the combinations that occur (some gene is in exactly them), largest first.
import type { RefKey } from '../types'

export type IntersectionMode = 'exact' | 'atLeast'

export interface UpsetSet {
  id: string
  name: string
  genes: RefKey[]
}

export interface Intersection {
  /** Stable key: the member ids, sorted, joined by '|'. */
  key: string
  /** Member set ids, in the order of the sets. */
  members: string[]
  /** Gene keys, in the order they first occur in the sets. */
  genes: RefKey[]
}

export const keyOf = (members: string[]) => [...members].sort().join('|')

/** All non-empty combinations, sorted by size (then fewer members, then set order). */
export function computeIntersections(sets: UpsetSet[], mode: IntersectionMode): Intersection[] {
  const order = new Map(sets.map((s, i) => [s.id, i]))
  // Membership of every gene, and genes in first-occurrence order.
  const membership = new Map<RefKey, string[]>()
  for (const s of sets) {
    for (const g of new Set(s.genes)) {
      const m = membership.get(g)
      if (m) m.push(s.id)
      else membership.set(g, [s.id])
    }
  }
  // Exact combinations: genes grouped by their membership.
  const exact = new Map<string, Intersection>()
  for (const [gene, members] of membership) {
    const key = keyOf(members)
    let col = exact.get(key)
    if (!col) exact.set(key, (col = { key, members: [...members].sort((a, b) => order.get(a)! - order.get(b)!), genes: [] }))
    col.genes.push(gene)
  }
  let columns = [...exact.values()]
  if (mode === 'atLeast') {
    // Same columns; each holds every gene whose membership includes all of the column's members.
    columns = columns.map((col) => ({
      ...col,
      genes: [...membership].filter(([, m]) => col.members.every((id) => m.includes(id))).map(([g]) => g),
    }))
  }
  const firstSet = (c: Intersection) => Math.min(...c.members.map((id) => order.get(id)!))
  return columns.sort(
    (a, b) => b.genes.length - a.genes.length || a.members.length - b.members.length || firstSet(a) - firstSet(b) || a.key.localeCompare(b.key),
  )
}

/** File name without its extension (keeps the sheet part of "book.xlsx › Sheet1"). */
export function shortSetName(name: string): string {
  const [file, ...sheet] = name.split(' › ')
  const base = file.replace(/\.[A-Za-z0-9]{1,5}$/, '')
  return sheet.length ? `${base} › ${sheet.join(' › ')}` : base
}

/** Name of a column as a Flame list, e.g. "wp45 ∩ wp179 (only)" or "wp45 ∩ wp179". */
export function intersectionName(members: string[], names: ReadonlyMap<string, string>, mode: IntersectionMode): string {
  const parts = members.map((id) => shortSetName(names.get(id) ?? id))
  const joined = parts.join(' ∩ ')
  if (mode === 'atLeast') return members.length === 1 ? `${joined} (all)` : joined
  return members.length === 1 ? `only ${joined}` : `${joined} (only)`
}

/** Plain-language description of a column, for tooltips and screen readers. */
export function describeIntersection(members: string[], names: ReadonlyMap<string, string>, total: number, mode: IntersectionMode): string {
  const list = members.map((id) => names.get(id) ?? id)
  const which = list.length === 1 ? list[0] : `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`
  if (mode === 'atLeast') return list.length === 1 ? `Genes in ${which}` : `Genes in all of ${which}`
  if (list.length === total) return `Genes in all ${total} documents/sheets`
  return list.length === 1 ? `Genes only in ${which}` : `Genes in ${which} and in no other document/sheet`
}
