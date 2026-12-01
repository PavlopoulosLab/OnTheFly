// Table row model for EntityTable: display values, filtering, sorting and CSV export (pure functions).

import { CATEGORY_BY_KEY, categoryOf, isGene } from '../categories'
import { displayId, sourceLink } from '../links'
import { sectionForPage, targetName } from '../sections'
import type { CategoryKey, DocumentInfo, DocumentSection, EntityRef, LoadedDocument, ProteinInfo, RefKey } from '../types'
import { refKey } from '../types'
import type { EntityGroup } from './grouping'
import { alsoFoundUnambiguously } from './grouping'

/** Mentions of a row in one document, or in one worksheet of a spreadsheet. */
export interface DocCount {
  docId: string
  /** The worksheet, for spreadsheet mentions; null otherwise. */
  section: DocumentSection | null
  /** targetName(info, section): "file.pdf" or "file.xlsx › Sheet1". */
  name: string
  count: number
}

export interface EntityRow {
  group: EntityGroup
  /** STRING preferred name for an unambiguous protein, else the most frequent matched text. */
  name: string
  categoryLabel: string
  /** Display identifier(s), used for sorting and CSV. */
  identifier: string
  topSurface: string
  mentionCount: number
  docCounts: DocCount[]
  /** Ambiguous rows only: candidates that also occur as an unambiguous match. */
  alsoUnambiguous: ReadonlySet<RefKey>
  /** Lower-case text the search box matches against. */
  searchText: string
}

export type SortKey = 'name' | 'category' | 'identifier' | 'matched' | 'mentions' | 'documents'
export type SortDir = 'asc' | 'desc'
export interface SortState {
  key: SortKey
  dir: SortDir
}

const EMPTY: ReadonlySet<RefKey> = new Set()

/** Name of one candidate: STRING preferred name for proteins, undefined when unknown. */
export function candidateName(ref: EntityRef, proteinInfo: Record<string, ProteinInfo>): string | undefined {
  return isGene(ref) ? proteinInfo[ref.id]?.name || undefined : undefined
}

/**
 * Mention counts of a group per document and, within a spreadsheet, per worksheet ("file.xlsx › Sheet1"),
 * in order of first mention (mentions are in document order, so sheets come in workbook order).
 */
export function mentionsPerTarget(group: EntityGroup, infos: ReadonlyMap<string, DocumentInfo>): DocCount[] {
  const out = new Map<string, DocCount>()
  for (const m of group.mentions) {
    const info = infos.get(m.docId)
    const section = info ? sectionForPage(info, m.page) : null
    const key = section ? `${m.docId}\u0000${section.firstPage}` : m.docId
    const entry = out.get(key)
    if (entry) entry.count++
    else out.set(key, { docId: m.docId, section, name: info ? targetName(info, section) : m.docId, count: 1 })
  }
  return [...out.values()]
}

export function buildRows(
  groups: EntityGroup[],
  docs: LoadedDocument[],
  proteinInfo: Record<string, ProteinInfo>,
): EntityRow[] {
  const infos = new Map(docs.map((d) => [d.info.id, d.info]))
  const also = alsoFoundUnambiguously(groups)
  return groups.map((group) => {
    const topSurface = group.surfaces[0]?.text ?? ''
    const name = (!group.ambiguous && candidateName(group.candidates[0], proteinInfo)) || topSurface
    const docCounts = mentionsPerTarget(group, infos)
    const categoryLabel = group.categories.map((c) => CATEGORY_BY_KEY[c].label).join(' / ')
    const identifier = group.candidates.map(displayId).join(', ')
    const searchText = [
      name,
      categoryLabel,
      ...group.surfaces.map((s) => s.text),
      ...group.candidates.flatMap((c) => [c.id, displayId(c), candidateName(c, proteinInfo) ?? '']),
    ]
      .join('\n')
      .toLowerCase()
    return {
      group,
      name,
      categoryLabel,
      identifier,
      topSurface,
      mentionCount: group.mentions.length,
      docCounts,
      alsoUnambiguous: also.get(group.id) ?? EMPTY,
      searchText,
    }
  })
}

/** Rows with at least one shown category whose search text contains every word of `query`. */
export function filterRows(rows: EntityRow[], shown: ReadonlySet<CategoryKey>, query: string): EntityRow[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  return rows.filter(
    (r) => r.group.categories.some((c) => shown.has(c)) && words.every((w) => r.searchText.includes(w)),
  )
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

/** Sorted copy of `rows`; ties are broken by name, then group id, so the order is stable. */
export function sortRows(rows: EntityRow[], { key, dir }: SortState): EntityRow[] {
  const sign = dir === 'asc' ? 1 : -1
  const primary = (a: EntityRow, b: EntityRow): number => {
    switch (key) {
      case 'name':
        return collator.compare(a.name, b.name)
      case 'category':
        return collator.compare(a.categoryLabel, b.categoryLabel)
      case 'identifier':
        return collator.compare(a.identifier, b.identifier)
      case 'matched':
        return collator.compare(a.topSurface, b.topSurface)
      case 'mentions':
        return a.mentionCount - b.mentionCount
      case 'documents':
        return a.docCounts.length - b.docCounts.length || a.mentionCount - b.mentionCount
    }
  }
  return [...rows].sort(
    (a, b) => sign * primary(a, b) || collator.compare(a.name, b.name) || (a.group.id < b.group.id ? -1 : a.group.id > b.group.id ? 1 : 0),
  )
}

/** Candidates of a row that belong to a shown category (all candidates of an unambiguous row are shown). */
export function shownCandidates(row: EntityRow, shown: ReadonlySet<CategoryKey>): EntityRef[] {
  return row.group.candidates.filter((c) => shown.has(categoryOf(c)!.key))
}

/** "p53 ×3, TP53 ×1" */
export function formatSurfaces(row: EntityRow, max = Infinity): string {
  const parts = row.group.surfaces.slice(0, max).map((s) => `${s.text} ×${s.count}`)
  const rest = row.group.surfaces.length - parts.length
  return parts.join(', ') + (rest > 0 ? `, +${rest} more` : '')
}

// ---------------------------------------------------------------------------
// CSV
// ---------------------------------------------------------------------------

/** Quotes a CSV cell; text cells starting with = + - @ are prefixed with ' so spreadsheets do not run them as formulas. */
/** One CSV cell; text starting with = + - @ is prefixed with ' so spreadsheets do not run it as a formula. */
export function csvCell(value: string | number): string {
  if (typeof value === 'number') return String(value)
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}

/** CSV of the given rows; ambiguous rows give one line per shown candidate. */
export function rowsToCsv(
  rows: EntityRow[],
  opts: { includeDocuments: boolean; proteinInfo: Record<string, ProteinInfo>; shown: ReadonlySet<CategoryKey> },
): string {
  const header = ['Name', 'Category', 'Identifier', 'Link', 'Type code', 'Description', 'Matched text', 'Mentions']
  if (opts.includeDocuments) header.push('Documents')
  header.push('Ambiguous')
  const lines = [header.map(csvCell).join(',')]
  for (const row of rows) {
    const candidates = row.group.ambiguous ? shownCandidates(row, opts.shown) : row.group.candidates
    for (const c of candidates) {
      const cells: (string | number)[] = [
        row.group.ambiguous ? candidateName(c, opts.proteinInfo) ?? row.topSurface : row.name,
        categoryOf(c)!.label,
        displayId(c),
        sourceLink(c, isGene(c) ? opts.proteinInfo[c.id] : undefined)?.url ?? '',
        c.type,
        isGene(c) ? opts.proteinInfo[c.id]?.annotation ?? '' : '',
        formatSurfaces(row).replace(/×/g, 'x'),
        row.mentionCount,
      ]
      if (opts.includeDocuments) cells.push(row.docCounts.map((d) => `${d.name} (${d.count})`).join('; '))
      cells.push(row.group.ambiguous ? `yes (${row.group.candidates.length} candidates)` : 'no')
      lines.push(cells.map(csvCell).join(','))
    }
  }
  return lines.join('\r\n') + '\r\n'
}

/** Keys that "Select all" turns on for the given rows (distinct, in row order). */
export function selectAllKeys(rows: EntityRow[], shown: ReadonlySet<CategoryKey>, includeAmbiguous: boolean): RefKey[] {
  const keys = new Set<RefKey>()
  for (const r of rows) {
    if (!r.group.ambiguous) keys.add(r.group.id)
    else if (includeAmbiguous) for (const c of shownCandidates(r, shown)) keys.add(refKey(c))
  }
  return [...keys]
}

/** Every selectable key in the given rows (what "Select none" turns off). */
export function allSelectableKeys(rows: EntityRow[], shown: ReadonlySet<CategoryKey>): RefKey[] {
  return selectAllKeys(rows, shown, true)
}
