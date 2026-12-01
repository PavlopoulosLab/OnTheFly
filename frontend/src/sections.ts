import type { DocumentInfo, DocumentSection } from './types'

/** Worksheets of a document (empty for non-spreadsheets). */
export function sectionsOf(info: DocumentInfo): DocumentSection[] {
  return info.sections ?? []
}

/** The sheet containing a 0-based page index, or null when the document has no sheets or the page is outside them. */
export function sectionForPage(info: DocumentInfo, page: number): DocumentSection | null {
  for (const s of sectionsOf(info)) if (page >= s.firstPage && page <= s.lastPage) return s
  return null
}

/** Whether a 0-based page index lies in a sheet (a null sheet means "whole document"). */
export function pageInSection(page: number, section: DocumentSection | null | undefined): boolean {
  return !section || (page >= section.firstPage && page <= section.lastPage)
}

/** Name used for Flame lists, CSV files and tables: "file.xlsx › Sheet1", or just the file name. */
export function targetName(info: DocumentInfo, section: DocumentSection | null | undefined): string {
  return section ? `${info.name} › ${section.name}` : info.name
}
