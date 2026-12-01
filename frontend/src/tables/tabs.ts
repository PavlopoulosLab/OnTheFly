// Category tabs of the entity table: "All sources" plus one tab per category group (CategoryDef.group). Pure functions.

import type { CategoryDef } from '../categories'
import { CATEGORIES } from '../categories'
import type { CategoryKey } from '../types'
import type { EntityRow } from './rows'

export type CategoryGroup = CategoryDef['group']
export type TabId = 'all' | CategoryGroup

export interface EntityTab {
  id: TabId
  /** "All sources" or the group name, e.g. "Genes/proteins". */
  label: string
  /** Rows in this tab (ignoring the search box). */
  count: number
  /** Highlight colour of the group's first category; undefined for "All sources". */
  color?: string
}

/** Category groups in CATEGORIES order. */
export const CATEGORY_GROUPS: CategoryGroup[] = [...new Set(CATEGORIES.map((c) => c.group))]

const ALL_KEYS: ReadonlySet<CategoryKey> = new Set(CATEGORIES.map((c) => c.key))
const KEYS_BY_GROUP = new Map<CategoryGroup, ReadonlySet<CategoryKey>>(
  CATEGORY_GROUPS.map((g) => [g, new Set(CATEGORIES.filter((c) => c.group === g).map((c) => c.key))]),
)

/** Categories a tab shows: every category for "All sources", else the categories of that group. */
export function tabCategories(tab: TabId): ReadonlySet<CategoryKey> {
  return tab === 'all' ? ALL_KEYS : KEYS_BY_GROUP.get(tab) ?? new Set()
}

/** Whether a row belongs to a tab (an ambiguous row belongs to the tab of every candidate's category). */
export function rowInTab(row: EntityRow, tab: TabId): boolean {
  const keys = tabCategories(tab)
  return row.group.categories.some((c) => keys.has(c))
}

/** "All sources" (always) followed by the groups that have at least one row, in CATEGORIES order. */
export function tabsFor(rows: EntityRow[]): EntityTab[] {
  const tabs: EntityTab[] = [{ id: 'all', label: 'All sources', count: rows.length }]
  for (const g of CATEGORY_GROUPS) {
    const count = rows.filter((r) => rowInTab(r, g)).length
    if (count > 0) tabs.push({ id: g, label: g, count, color: CATEGORIES.find((c) => c.group === g)!.color })
  }
  return tabs
}

/** Short file-name-safe name of a tab: "all", "genes", "chemicals", "gene_ontology", "diseases_phenotypes", ... */
export function tabSlug(tab: TabId): string {
  if (tab === 'Genes/proteins') return 'genes'
  return slug(tab)
}

function slug(s: string): string {
  return (
    s
      .toLowerCase()
      .replace(/[^\w.-]+/g, '_')
      .replace(/_+/g, '_')
      .replace(/^[_.-]+|[_.-]+$/g, '') || 'entities'
  )
}

/**
 * CSV download name: "onthefly_<scope>_<tab>.csv", e.g. "onthefly_all_documents_genes.csv" or
 * "onthefly_data.xlsx_Sheet1_all.csv" (`scopeName` is "all documents" or targetName(info, sheet)).
 */
export function csvFileName(scopeName: string, tab: TabId): string {
  const scope = scopeName
    .replace(/[^\w.-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/_\./g, '.')
    .replace(/^[_.-]+|[_.-]+$/g, '')
  return `onthefly_${scope || 'document'}_${tabSlug(tab)}.csv`
}
