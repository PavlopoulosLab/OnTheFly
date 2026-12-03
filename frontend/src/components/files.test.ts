import { describe, expect, it } from 'vitest'
import { contentProblem, validateFiles } from './files'


describe('content and per-type size checks', () => {
  const bytes = (...v: (number | string)[]) =>
    new Uint8Array(v.flatMap((x) => (typeof x === 'string' ? [...x].map((c) => c.charCodeAt(0)) : [x])))
  it('accepts files whose content matches the extension', () => {
    expect(contentProblem('.pdf', bytes('%PDF-1.7 ...'))).toBeNull()
    expect(contentProblem('.docx', bytes(0x50, 0x4b, 0x03, 0x04, 'rest'))).toBeNull()
    expect(contentProblem('.txt', bytes('TP53 binds MDM2'))).toBeNull()
    expect(contentProblem('.doc', bytes('{\\rtf1 hello'))).toBeNull()
  })
  it('explains mismatches, password-protected Office files and web pages saved as .xls', () => {
    expect(contentProblem('.pdf', bytes(0x89, 'PNG', 0x0d, 0x0a, 0x1a, 0x0a))).toContain('it looks like a PNG image')
    expect(contentProblem('.docx', bytes(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1))).toContain('password')
    expect(contentProblem('.xls', bytes('<html><table>'))).toContain('web page')
    expect(contentProblem('.txt', bytes(0x00, 0x01, 0x02, 0x03, 0x00, 0x00, 'x'))).toContain('does not look like a .txt file')
  })
  it('limits office documents and spreadsheets separately', () => {
    const cfg = { maxFiles: 10, maxFileMB: 50, acceptedExtensions: ['.docx', '.xlsx', '.pdf'], maxOfficeMB: 10, maxSpreadsheetMB: 5 }
    const MB = 1024 * 1024
    const { accepted, rejected } = validateFiles(
      [
        { name: 'a.docx', size: 11 * MB },
        { name: 'b.xlsx', size: 6 * MB },
        { name: 'c.pdf', size: 40 * MB },
      ],
      cfg,
      0,
    )
    expect(accepted.map((f) => f.name)).toEqual(['c.pdf'])
    expect(rejected[0].reason).toContain('limited to 10 MB')
    expect(rejected[1].reason).toContain('spreadsheets are limited to 5 MB')
  })
})
