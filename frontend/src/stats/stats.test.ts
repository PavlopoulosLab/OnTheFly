import { describe, expect, it } from 'vitest'
import { groupEntities } from '../tables/grouping'
import { buildRows } from '../tables/rows'
import { ASPIRIN, CANCER, makeDoc, MT_CO2, PTGS2, TP53 } from '../tables/testDocs'
import { refKey } from '../types'
import { perGroup, rampIndex, rowKey, statsCsv, summarise, termTargetMatrix, topTerms } from './stats'
import { fontSize, layoutCloud } from './wordcloud'

const paper = makeDoc(
  'a',
  ['TP53 and p53 with aspirin. COX-2 in cancer.', 'TP53 again, aspirin, cancer, cancer.'],
  { TP53: 'p', p53: 'p', aspirin: 'c', 'COX-2': 'x', cancer: 'd' },
  { p: [TP53], c: [ASPIRIN], x: [MT_CO2, PTGS2], d: [CANCER] },
  { name: 'paper.pdf' },
)
const book = makeDoc(
  'b',
  ['TP53 aspirin', 'TP53'],
  { TP53: 'p', aspirin: 'c' },
  { p: [TP53], c: [ASPIRIN] },
  {
    name: 'book.xlsx',
    sections: [
      { name: 'S1', firstPage: 0, lastPage: 0 },
      { name: 'S2', firstPage: 1, lastPage: 1 },
    ],
  },
)
const docs = [paper, book]
const rows = buildRows(groupEntities(docs), docs, {})
const byName = (name: string) => rows.find((r) => r.name === name)!

describe('summarise', () => {
  it('counts distinct entities, mentions, genes, ambiguous and repeated terms, and documents/sheets', () => {
    expect(summarise(rows)).toEqual({
      entities: 4, // TP53, aspirin, COX-2 (ambiguous), cancer
      // TP53/p53: 3 in paper + 2 in book; aspirin: 2 + 1; COX-2: 1; cancer: 3
      mentions: 5 + 3 + 1 + 3,
      genes: 1,
      ambiguous: 1,
      repeated: 3,
      targets: 3, // paper.pdf, book.xlsx › S1, book.xlsx › S2
    })
  })
})

describe('perGroup', () => {
  it('counts entities and mentions per category group, largest first', () => {
    const groups = perGroup(rows)
    expect(groups.map((g) => g.group)).toEqual(['Genes/proteins', 'Chemicals', 'Diseases & phenotypes'])
    expect(groups[0]).toMatchObject({ entities: 2, mentions: byName('TP53').mentionCount + byName('COX-2').mentionCount })
  })
})

describe('topTerms', () => {
  it('ranks by mentions, then by name', () => {
    expect(topTerms(rows, 'all', 3, 'mentions').map((r) => r.name)).toEqual(['TP53', 'aspirin', 'cancer'])
  })
  it('ranks by number of documents/sheets and respects the tab and the limit', () => {
    expect(topTerms(rows, 'all', 2, 'documents').map((r) => r.name)).toEqual(['TP53', 'aspirin'])
    expect(topTerms(rows, 'Diseases & phenotypes', 10, 'mentions').map((r) => r.name)).toEqual(['cancer'])
  })
})

describe('termTargetMatrix', () => {
  it('lists mentions per document and sheet in document order', () => {
    const m = termTargetMatrix([byName('TP53'), byName('cancer')], ['paper.pdf', 'book.xlsx › S1', 'book.xlsx › S2', 'unused.pdf'])
    expect(m.targets).toEqual(['paper.pdf', 'book.xlsx › S1', 'book.xlsx › S2'])
    expect(m.counts).toEqual([
      [3, 1, 1],
      [3, 0, 0],
    ])
    expect(m.max).toBe(3)
  })
})

describe('helpers', () => {
  it('gives selection keys only for unambiguous rows', () => {
    expect(rowKey(byName('TP53'))).toBe(refKey(TP53))
    expect(rowKey(byName('COX-2'))).toBeNull()
  })
  it('maps values onto a sequential ramp with square-root scaling', () => {
    expect(rampIndex(0, 10, 7)).toBe(0)
    expect(rampIndex(10, 10, 7)).toBe(6)
    expect(rampIndex(1, 100, 7)).toBe(1)
  })
  it('quotes CSV cells', () => {
    expect(statsCsv(['a', 'b'], [['x,y', 2]])).toBe('a,b\r\n"x,y",2\r\n')
    // Spreadsheet formulas are neutralised.
    expect(statsCsv(['t'], [['=HYPERLINK("x")']])).toBe('t\r\n"\'=HYPERLINK(""x"")"\r\n')
  })
})

describe('layoutCloud', () => {
  const measure = (text: string, size: number) => text.length * size * 0.6
  const words = Array.from({ length: 40 }, (_, i) => ({ key: `k${i}`, text: `gene${i}`, weight: 40 - i }))

  it('places words inside the box without overlaps, biggest first, deterministically', () => {
    const a = layoutCloud(words, { width: 600, height: 300, measure })
    const b = layoutCloud(words, { width: 600, height: 300, measure })
    expect(a).toEqual(b)
    expect(a.placed.length + a.dropped.length).toBe(40)
    expect(a.placed[0].text).toBe('gene0')
    for (const p of a.placed) {
      expect(p.x - p.width / 2).toBeGreaterThanOrEqual(0)
      expect(p.x + p.width / 2).toBeLessThanOrEqual(600)
      expect(p.y - p.height / 2).toBeGreaterThanOrEqual(0)
      expect(p.y + p.height / 2).toBeLessThanOrEqual(300)
    }
    for (let i = 0; i < a.placed.length; i++)
      for (let j = i + 1; j < a.placed.length; j++) {
        const p = a.placed[i]
        const q = a.placed[j]
        const overlap = Math.abs(p.x - q.x) * 2 < p.width + q.width && Math.abs(p.y - q.y) * 2 < p.height + q.height
        expect(overlap).toBe(false)
      }
  })

  it('reports words that do not fit', () => {
    const tiny = layoutCloud(words, { width: 120, height: 40, measure })
    expect(tiny.dropped.length).toBeGreaterThan(0)
  })

  it('scales font sizes by the square root of the weight', () => {
    expect(fontSize(1, 1, 101, 10, 50)).toBe(10)
    expect(fontSize(101, 1, 101, 10, 50)).toBe(50)
    expect(fontSize(26, 1, 101, 10, 50)).toBe(30)
  })
})
