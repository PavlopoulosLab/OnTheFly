// Pure helpers of the viewer: which pages are shown, the sheet indicator and error messages.

import type { DocumentSection } from '../types'

/** 0-based, inclusive range of the pages the viewer shows. */
export interface PageRange {
  first: number
  last: number
}

/**
 * Pages to show: the sheet's pages clamped to the document, or every page when there is no sheet (or the
 * sheet lies entirely outside the document, which would otherwise show nothing). Empty documents give
 * `{ first: 0, last: -1 }`.
 */
export function visiblePageRange(numPages: number, section: DocumentSection | null | undefined): PageRange {
  const s = clampSection(numPages, section)
  return s ? { first: s.firstPage, last: s.lastPage } : { first: 0, last: numPages - 1 }
}

/** The sheet with its pages clamped to the document, or null when there is no sheet or none of it exists. */
export function clampSection(numPages: number, section: DocumentSection | null | undefined): DocumentSection | null {
  if (!section || numPages <= 0) return null
  const firstPage = Math.max(0, section.firstPage)
  const lastPage = Math.min(numPages - 1, section.lastPage)
  if (firstPage > lastPage) return null
  return firstPage === section.firstPage && lastPage === section.lastPage ? section : { ...section, firstPage, lastPage }
}

/** Indices of the pages in a range, in order. */
export function pagesOf(range: PageRange): number[] {
  const out: number[] = []
  for (let i = range.first; i <= range.last; i++) out.push(i)
  return out
}

/** Page numbers as users see them (1-based, the document's own numbering): "page 3" or "pages 3–5". */
export function pageSpan(firstPage: number, lastPage: number): string {
  return firstPage === lastPage ? `page ${firstPage + 1}` : `pages ${firstPage + 1}–${lastPage + 1}`
}

/** Toolbar indicator of the active sheet: "Sheet: Genes · pages 3–5". */
export function sheetLabel(section: DocumentSection): string {
  return `Sheet: ${section.name} · ${pageSpan(section.firstPage, section.lastPage)}`
}

/** pdf.js exception names that mean the document itself cannot be loaded (not a passing glitch). */
const FATAL_ERRORS = new Set([
  'InvalidPDFException',
  'MissingPDFException',
  'PasswordException',
  'UnexpectedResponseException',
  'UnknownErrorException',
])

function errorName(err: unknown): string {
  return err && typeof err === 'object' && 'name' in err && typeof err.name === 'string' ? err.name : ''
}

/**
 * Whether a failure while rendering a page means the whole document is unusable (e.g. the server deleted
 * the file after the retention period and pdf.js cannot fetch the rest of it). Other failures, such as a
 * canvas that is too large, only affect that page.
 */
export function isFatalPdfError(err: unknown): boolean {
  return FATAL_ERRORS.has(errorName(err))
}

/** Message shown to users when pdf.js cannot load or render a document. */
export function pdfErrorMessage(err: unknown): string {
  switch (errorName(err)) {
    case 'InvalidPDFException':
      return 'The converted document is not a valid PDF.'
    case 'MissingPDFException':
      return 'The document is no longer available on the server (uploaded files are deleted after a while). Please open it again.'
    case 'PasswordException':
      return 'This PDF is password protected and cannot be displayed.'
    case 'UnexpectedResponseException':
      return 'The server did not return the document. Please open it again.'
  }
  const message = err instanceof Error ? err.message : typeof err === 'string' ? err : ''
  return `The document could not be displayed${message ? `: ${message}` : '.'}`
}
