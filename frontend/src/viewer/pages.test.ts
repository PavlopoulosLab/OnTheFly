import { describe, expect, it } from 'vitest'
import {
  clampSection,
  isFatalPdfError,
  pageSpan,
  pagesOf,
  pdfErrorMessage,
  sheetLabel,
  visiblePageRange,
} from './pages'

function pdfError(name: string, message = 'x'): Error {
  const e = new Error(message)
  e.name = name
  return e
}

describe('visiblePageRange', () => {
  it('shows every page without a sheet', () => {
    expect(visiblePageRange(5, null)).toEqual({ first: 0, last: 4 })
    expect(visiblePageRange(5, undefined)).toEqual({ first: 0, last: 4 })
  })

  it("shows only the sheet's pages", () => {
    expect(visiblePageRange(10, { name: 'Genes', firstPage: 3, lastPage: 5 })).toEqual({ first: 3, last: 5 })
    expect(visiblePageRange(10, { name: 'One', firstPage: 9, lastPage: 9 })).toEqual({ first: 9, last: 9 })
  })

  it('clamps a sheet to the document and falls back to all pages when none of it exists', () => {
    expect(visiblePageRange(4, { name: 'S', firstPage: 2, lastPage: 7 })).toEqual({ first: 2, last: 3 })
    expect(visiblePageRange(4, { name: 'S', firstPage: 6, lastPage: 7 })).toEqual({ first: 0, last: 3 })
  })

  it('is empty for a document without pages', () => {
    expect(pagesOf(visiblePageRange(0, { name: 'S', firstPage: 0, lastPage: 1 }))).toEqual([])
    expect(pagesOf(visiblePageRange(0, null))).toEqual([])
  })
})

describe('clampSection', () => {
  it('returns the same object when nothing is clamped', () => {
    const s = { name: 'S', firstPage: 1, lastPage: 2 }
    expect(clampSection(5, s)).toBe(s)
    expect(clampSection(2, s)).toEqual({ name: 'S', firstPage: 1, lastPage: 1 })
    expect(clampSection(1, s)).toBeNull()
    expect(clampSection(5, null)).toBeNull()
  })
})

describe('pagesOf', () => {
  it('lists the indices of a range', () => {
    expect(pagesOf({ first: 2, last: 4 })).toEqual([2, 3, 4])
  })
})

describe('sheet indicator', () => {
  it("uses the document's 1-based page numbers", () => {
    expect(sheetLabel({ name: 'Genes', firstPage: 2, lastPage: 4 })).toBe('Sheet: Genes · pages 3–5')
    expect(sheetLabel({ name: 'Summary', firstPage: 0, lastPage: 0 })).toBe('Sheet: Summary · page 1')
    expect(pageSpan(4, 4)).toBe('page 5')
  })
})

describe('pdf errors', () => {
  it('explains the pdf.js exceptions', () => {
    expect(pdfErrorMessage(pdfError('MissingPDFException'))).toMatch(/no longer available/)
    expect(pdfErrorMessage(pdfError('PasswordException'))).toMatch(/password protected/)
    expect(pdfErrorMessage(pdfError('InvalidPDFException'))).toMatch(/not a valid PDF/)
    expect(pdfErrorMessage(pdfError('UnexpectedResponseException'))).toMatch(/did not return/)
    expect(pdfErrorMessage(pdfError('Error', 'boom'))).toBe('The document could not be displayed: boom')
    expect(pdfErrorMessage(null)).toBe('The document could not be displayed.')
  })

  it('treats only document-level failures as fatal for a page render', () => {
    expect(isFatalPdfError(pdfError('MissingPDFException'))).toBe(true)
    expect(isFatalPdfError(pdfError('UnexpectedResponseException'))).toBe(true)
    // pdf.js rejects with plain objects that carry a name, too.
    expect(isFatalPdfError({ name: 'InvalidPDFException', message: 'bad' })).toBe(true)
    expect(isFatalPdfError(pdfError('RenderingCancelledException'))).toBe(false)
    expect(isFatalPdfError(new Error('Canvas 2D context unavailable'))).toBe(false)
    expect(isFatalPdfError(undefined)).toBe(false)
  })
})
