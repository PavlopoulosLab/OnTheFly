// Sheet tabs of spreadsheets: which worksheet of a document is shown, and the entity-panel scope.
import { sectionForPage, sectionsOf } from '../sections'
import type { DocumentInfo, DocumentSection, LoadedDocument } from '../types'

/** Active sheet per document id: index into DocumentInfo.sections, or null for the whole document (all sheets). */
export type ActiveSections = Record<string, number | null>

/** The active sheet of a document, or null (whole document, no sheets, or an index that no longer exists). */
export function activeSectionOf(info: DocumentInfo, index: number | null | undefined): DocumentSection | null {
  if (index == null) return null
  return sectionsOf(info)[index] ?? null
}

/** Index of the sheet that contains a 0-based page, or null when the document has no sheet there. */
export function sectionIndexForPage(info: DocumentInfo, page: number): number | null {
  const section = sectionForPage(info, page)
  return section ? sectionsOf(info).indexOf(section) : null
}

/**
 * The sheet to show so that a mention on `page` is visible: the current one when it already shows the
 * page (including null = all sheets), otherwise the sheet that contains the page.
 */
export function sectionIndexForFocus(info: DocumentInfo, current: number | null | undefined, page: number): number | null {
  const shown = activeSectionOf(info, current)
  if (current == null || (shown && page >= shown.firstPage && page <= shown.lastPage)) return current ?? null
  return sectionIndexForPage(info, page)
}

/** Sheet tab reached with a navigation key (ArrowLeft/Right, Home, End); positions are 0 = "All sheets", i+1 = sheet i. */
export function nextSheetTab(current: number | null, count: number, key: string): number | null | undefined {
  const tabs = count + 1
  const pos = current == null ? 0 : current + 1
  let next: number
  if (key === 'ArrowRight') next = (pos + 1) % tabs
  else if (key === 'ArrowLeft') next = (pos - 1 + tabs) % tabs
  else if (key === 'Home') next = 0
  else if (key === 'End') next = tabs - 1
  else return undefined
  return next === 0 ? null : next - 1
}

/** Entries of removed documents dropped (same object when nothing changes). */
export function pruneActiveSections(active: ActiveSections, docs: LoadedDocument[]): ActiveSections {
  const ids = new Set(docs.map((d) => d.info.id))
  const stale = Object.keys(active).filter((id) => !ids.has(id))
  if (stale.length === 0) return active
  const next = { ...active }
  stale.forEach((id) => delete next[id])
  return next
}

/** Entity-panel scope chosen by the user. */
export type EntityScope = 'document' | 'sheet' | 'all'

/**
 * The scope actually used: "This sheet" needs an active sheet (otherwise the whole document), "This
 * document" needs an active document (otherwise all documents). With a single document and no sheet
 * scope, "all" and "document" are the same and "document" is used.
 */
export function effectiveScope(
  scope: EntityScope,
  docCount: number,
  hasActiveDoc: boolean,
  activeSection: DocumentSection | null,
): EntityScope {
  if (!hasActiveDoc) return 'all'
  if (scope === 'sheet') return activeSection ? 'sheet' : 'document'
  if (scope === 'all' && docCount > 1) return 'all'
  return 'document'
}
