import { describe, expect, it } from 'vitest'
import { ASPIRIN, MT_CO2, PTGS2, TP53, makeDoc } from '../tables/testDocs'
import { refKey } from '../types'
import { MERGED_LIST_NAME, documentOrganisms, genesPerDocument, planFlameLists } from './lists'

const MOUSE_TRP53 = { type: 10090, id: 'ENSMUSP00000104298' }

const a = makeDoc('a', ['TP53 aspirin COX-2'], { TP53: 'p', aspirin: 'c', 'COX-2': 'amb' }, { p: [TP53], c: [ASPIRIN], amb: [PTGS2, MT_CO2] }, { name: 'paper.pdf' })
const b = makeDoc('b', ['PTGS2 and TP53'], { PTGS2: 'x', TP53: 'y' }, { x: [PTGS2], y: [TP53] }, { name: 'paper.pdf' })
const m = makeDoc('m', ['Trp53'], { Trp53: 'k' }, { k: [MOUSE_TRP53] }, { name: 'mouse.pdf', taxid: 10090 })

describe('Flame lists', () => {
  it('collects gene candidates per document, including ambiguous ones, and skips other categories', () => {
    const per = genesPerDocument([a, b, m])
    expect(per.map((d) => d.doc.info.id)).toEqual(['a', 'b', 'm'])
    expect(per[0].geneKeys).toEqual([refKey(TP53), refKey(PTGS2), refKey(MT_CO2)])
    expect(documentOrganisms(per)).toEqual([9606, 10090])
  })

  it('makes one list per document with only the selected genes occurring in it', () => {
    const selected = new Set([refKey(TP53), refKey(MT_CO2), refKey(ASPIRIN)])
    const plan = planFlameLists(genesPerDocument([a, b, m]), selected, 9606, 'perDocument')
    expect(plan.lists).toEqual([
      { name: 'paper.pdf', genes: [TP53.id, MT_CO2.id] },
      { name: 'paper.pdf (2)', genes: [TP53.id] },
    ])
    expect(plan.genes).toEqual([refKey(TP53), refKey(MT_CO2)])
    expect(plan.breakdown.map((x) => x.selected.length)).toEqual([2, 1])
    expect(plan.skipped).toEqual([])
  })

  it('makes one merged list without duplicates', () => {
    const selected = new Set([refKey(TP53), refKey(PTGS2)])
    const plan = planFlameLists(genesPerDocument([a, b]), selected, 9606, 'merged')
    expect(plan.lists).toEqual([{ name: MERGED_LIST_NAME, genes: [TP53.id, PTGS2.id] }])
  })

  it('sends only genes of the chosen organism and reports the others as skipped', () => {
    const selected = new Set([refKey(TP53), refKey(MOUSE_TRP53)])
    const plan = planFlameLists(genesPerDocument([a, m]), selected, 10090, 'perDocument')
    expect(plan.lists).toEqual([{ name: 'mouse.pdf', genes: [MOUSE_TRP53.id] }])
    expect(plan.skipped).toEqual([refKey(TP53)])
  })

  it('leaves out empty lists', () => {
    // MT-CO2 only occurs (as an ambiguous candidate) in document a.
    const plan = planFlameLists(genesPerDocument([a, b]), new Set([refKey(MT_CO2)]), 9606, 'perDocument')
    expect(plan.lists).toEqual([{ name: 'paper.pdf', genes: [MT_CO2.id] }])
    expect(plan.breakdown.map((x) => x.selected.length)).toEqual([1, 0])
    expect(planFlameLists(genesPerDocument([a, b]), new Set(), 9606, 'merged').lists).toEqual([])
  })
})
