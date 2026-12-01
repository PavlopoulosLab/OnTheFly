import { describe, expect, it } from 'vitest'
import { DEFAULT_CATEGORIES } from '../categories'
import type { CategoryKey } from '../types'
import { refKey } from '../types'
import { groupEntities } from './grouping'
import { buildRows, filterRows, rowsToCsv, selectAllKeys, sortRows } from './rows'
import { ASPIRIN, CANCER, MT_CO2, PTGS2, TP53, makeDoc } from './testDocs'

const ALL: ReadonlySet<CategoryKey> = new Set(DEFAULT_CATEGORIES)
const proteinInfo = { [TP53.id]: { id: TP53.id, name: 'TP53', annotation: 'Cellular tumor antigen p53' } }

function rowsOf() {
  const doc = makeDoc(
    'a',
    ['p53 p53 p53 aspirin aspirin COX-2 PTGS2'],
    { p53: 'p', aspirin: 'c', 'COX-2': 'amb', PTGS2: 'ptgs2' },
    { p: [TP53], c: [ASPIRIN], amb: [PTGS2, MT_CO2], ptgs2: [PTGS2] },
    { name: 'paper, "draft".pdf' },
  )
  return buildRows(groupEntities([doc]), [doc], proteinInfo)
}

describe('rows', () => {
  it('names proteins after STRING and others after the most frequent surface', () => {
    const rows = rowsOf()
    expect(rows.find((r) => r.group.id === refKey(TP53))!.name).toBe('TP53')
    expect(rows.find((r) => r.group.id === refKey(ASPIRIN))!.name).toBe('aspirin')
    expect(rows.find((r) => r.group.ambiguous)!.name).toBe('COX-2')
    expect([...rows.find((r) => r.group.ambiguous)!.alsoUnambiguous]).toEqual([refKey(PTGS2)])
  })

  it('sorts by mentions and by name in both directions', () => {
    const rows = rowsOf()
    expect(sortRows(rows, { key: 'mentions', dir: 'desc' }).map((r) => r.name)).toEqual(['TP53', 'aspirin', 'COX-2', 'PTGS2'])
    expect(sortRows(rows, { key: 'name', dir: 'asc' }).map((r) => r.name)).toEqual(['aspirin', 'COX-2', 'PTGS2', 'TP53'])
    expect(sortRows(rows, { key: 'name', dir: 'desc' }).map((r) => r.name)).toEqual(['TP53', 'PTGS2', 'COX-2', 'aspirin'])
  })

  it('filters by category and by search words', () => {
    const rows = rowsOf()
    expect(filterRows(rows, new Set<CategoryKey>(['chemical']), '').map((r) => r.name)).toEqual(['aspirin'])
    expect(filterRows(rows, ALL, 'tumor').length).toBe(0) // annotations are not searched
    expect(filterRows(rows, ALL, 'p53').map((r) => r.name)).toEqual(['TP53'])
    expect(filterRows(rows, ALL, 'cid 2244').map((r) => r.name)).toEqual(['aspirin'])
  })

  it('selects ambiguous candidates only when asked', () => {
    const rows = rowsOf()
    expect(selectAllKeys(rows, ALL, false).sort()).toEqual([refKey(TP53), refKey(ASPIRIN), refKey(PTGS2)].sort())
    expect(selectAllKeys(rows, ALL, true)).toContain(refKey(MT_CO2))
  })

  it('exports CSV with one line per ambiguous candidate and quoted cells', () => {
    const csv = rowsToCsv(sortRows(rowsOf(), { key: 'mentions', dir: 'desc' }), { includeDocuments: true, proteinInfo, shown: ALL })
    const lines = csv.trim().split('\r\n')
    expect(lines[0]).toBe('Name,Category,Identifier,Link,Type code,Description,Matched text,Mentions,Documents,Ambiguous')
    expect(lines[1]).toBe('TP53,Gene / protein,ENSP00000269305,https://www.ensembl.org/id/ENSP00000269305,9606,Cellular tumor antigen p53,p53 x3,3,"paper, ""draft"".pdf (3)",no')
    expect(lines).toHaveLength(1 + 5) // TP53, aspirin, two COX-2 candidates, PTGS2
    expect(lines.filter((l) => l.includes('yes (2 candidates)'))).toHaveLength(2)
  })

  it('returns distinct keys from Select all even when a candidate is also an unambiguous row', () => {
    const keys = selectAllKeys(rowsOf(), ALL, true)
    expect(keys.filter((k) => k === refKey(PTGS2))).toHaveLength(1)
  })

  it('counts mentions per document and per worksheet, named "file › sheet"', () => {
    const sheets = [
      { name: 'Sheet1', firstPage: 0, lastPage: 0 },
      { name: 'Sheet2', firstPage: 1, lastPage: 2 },
    ]
    const book = makeDoc('x', ['TP53', 'TP53 cancer', 'TP53'], { TP53: 'p', cancer: 'd' }, { p: [TP53], d: [CANCER] }, { name: 'book.xlsx', sections: sheets })
    const pdf = makeDoc('y', ['TP53'], { TP53: 'p' }, { p: [TP53] }, { name: 'paper.pdf' })
    const rows = buildRows(groupEntities([book, pdf]), [book, pdf], proteinInfo)
    const tp53 = rows.find((r) => r.group.id === refKey(TP53))!
    expect(tp53.docCounts).toEqual([
      { docId: 'x', section: sheets[0], name: 'book.xlsx › Sheet1', count: 1 },
      { docId: 'x', section: sheets[1], name: 'book.xlsx › Sheet2', count: 2 },
      { docId: 'y', section: null, name: 'paper.pdf', count: 1 },
    ])
    const csv = rowsToCsv(rows, { includeDocuments: true, proteinInfo, shown: ALL })
    expect(csv).toContain('book.xlsx › Sheet1 (1); book.xlsx › Sheet2 (2); paper.pdf (1)')
  })
})
