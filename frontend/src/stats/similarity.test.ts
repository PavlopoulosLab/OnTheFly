import { describe, expect, it } from 'vitest'
import { groupEntities } from '../tables/grouping'
import { buildRows } from '../tables/rows'
import { ASPIRIN, CANCER, makeDoc, MT_CO2, TP53 } from '../tables/testDocs'
import { buildUnits, clusterOrder, reorder, sharedTerms, similarity, similarityMatrix } from './similarity'

const m = (o: Record<string, number>) => new Map(Object.entries(o))

describe('similarity', () => {
  it('Jaccard counts shared distinct terms over all distinct terms', () => {
    expect(similarity(m({ a: 5, b: 1 }), m({ b: 9, c: 1 }), 'jaccard')).toBeCloseTo(1 / 3)
    expect(similarity(m({ a: 1 }), m({ a: 7 }), 'jaccard')).toBe(1)
    expect(similarity(m({ a: 1 }), m({ b: 1 }), 'jaccard')).toBe(0)
    expect(similarity(m({}), m({ b: 1 }), 'jaccard')).toBe(0)
  })
  it('cosine weighs terms by their mentions', () => {
    expect(similarity(m({ a: 1, b: 1 }), m({ a: 1, b: 1 }), 'cosine')).toBeCloseTo(1)
    expect(similarity(m({ a: 10, b: 1 }), m({ a: 1, b: 10 }), 'cosine')).toBeCloseTo(20 / 101)
  })
})

describe('units and matrix', () => {
  const p1 = makeDoc('p1', ['TP53 aspirin cancer'], { TP53: 'p', aspirin: 'c', cancer: 'd' }, { p: [TP53], c: [ASPIRIN], d: [CANCER] }, { name: 'one.pdf' })
  const p2 = makeDoc('p2', ['TP53 TP53 aspirin'], { TP53: 'p', aspirin: 'c' }, { p: [TP53], c: [ASPIRIN] }, { name: 'two.pdf' })
  const book = makeDoc(
    'b',
    ['TP53 cancer', 'COX-2'],
    { TP53: 'p', cancer: 'd', 'COX-2': 'x' },
    { p: [TP53], d: [CANCER], x: [MT_CO2] },
    { name: 'book.xlsx', sections: [{ name: 'S1', firstPage: 0, lastPage: 0 }, { name: 'S2', firstPage: 1, lastPage: 1 }] },
  )
  const docs = [p1, p2, book]
  const rows = buildRows(groupEntities(docs), docs, {})
  const names = new Map(docs.map((d) => [d.info.id, d.info.name]))
  const order = docs.map((d) => d.info.id)

  it('builds one unit per document, or per worksheet, in the order the documents are open', () => {
    expect(buildUnits(rows, order, false, names).map((u) => u.name)).toEqual(['one.pdf', 'two.pdf', 'book.xlsx'])
    const split = buildUnits(rows, order, true, names)
    expect(split.map((u) => u.name)).toEqual(['one.pdf', 'two.pdf', 'book.xlsx › S1', 'book.xlsx › S2'])
    expect(split[1].terms.size).toBe(2)
  })

  it('computes a symmetric matrix with 1 on the diagonal and shared-term counts', () => {
    const units = buildUnits(rows, order, false, names)
    const mx = similarityMatrix(units, 'jaccard')
    expect(mx.values[0][0]).toBe(1)
    expect(mx.values[0][1]).toBeCloseTo(2 / 3) // one: TP53, aspirin, cancer; two: TP53, aspirin
    expect(mx.values[1][0]).toBe(mx.values[0][1])
    expect(mx.shared[0][2]).toBe(2) // TP53 and cancer
    expect(sharedTerms(units[0], units[1]).length).toBe(2)
  })

  it('orders similar units next to each other when clustered', () => {
    const v = [
      [1, 0.1, 0.9, 0.1],
      [0.1, 1, 0.1, 0.8],
      [0.9, 0.1, 1, 0.2],
      [0.1, 0.8, 0.2, 1],
    ]
    const order = clusterOrder(v)
    expect([...order].sort()).toEqual([0, 1, 2, 3])
    const pos = (i: number) => order.indexOf(i)
    expect(Math.abs(pos(0) - pos(2))).toBe(1)
    expect(Math.abs(pos(1) - pos(3))).toBe(1)
    const r = reorder({ units: v.map((_, i) => ({ key: `${i}`, name: `${i}`, terms: new Map() })), values: v, shared: v }, order)
    expect(r.values[0][0]).toBe(1)
  })
})
