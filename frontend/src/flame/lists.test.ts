import { describe, expect, it } from 'vitest'
import { ASPIRIN, MT_CO2, PTGS2, TP53, makeDoc } from '../tables/testDocs'
import type { DocumentSection, LoadedDocument } from '../types'
import { refKey } from '../types'
import type { FlameTarget } from './lists'
import {
  FLAME_MAX_IDS_PER_LIST,
  FLAME_MAX_LISTS,
  FLAME_MAX_NAME_CHARS,
  MERGED_LIST_NAME,
  allTargets,
  defaultOrganism,
  flameRequestLists,
  flameTargets,
  groupByOrganism,
  planFlameLists,
  selectedGenesOf,
  shortenName,
  uniqueNames,
} from './lists'

const MOUSE_TRP53 = { type: 10090, id: 'ENSMUSP00000104298' }

const withSheets = (doc: LoadedDocument, sections: DocumentSection[]): LoadedDocument => ({ ...doc, info: { ...doc.info, sections } })

const a = makeDoc('a', ['TP53 aspirin COX-2'], { TP53: 'p', aspirin: 'c', 'COX-2': 'amb' }, { p: [TP53], c: [ASPIRIN], amb: [PTGS2, MT_CO2] }, { name: 'paper.pdf' })
const b = makeDoc('b', ['PTGS2 and TP53'], { PTGS2: 'x', TP53: 'y' }, { x: [PTGS2], y: [TP53] }, { name: 'paper.pdf' })
const m = makeDoc('m', ['Trp53'], { Trp53: 'k' }, { k: [MOUSE_TRP53] }, { name: 'mouse.pdf', taxid: 10090 })
// Workbook: sheet "Up" on pages 0-1, sheet "Down" on page 2, sheet "Empty" on page 3.
const book = withSheets(
  makeDoc('w', ['TP53', 'PTGS2 TP53', 'MT-CO2', 'nothing'], { TP53: 'p', PTGS2: 'x', 'MT-CO2': 'o' }, { p: [TP53], x: [PTGS2], o: [MT_CO2] }, { name: 'book.xlsx' }),
  [
    { name: 'Up', firstPage: 0, lastPage: 1 },
    { name: 'Down', firstPage: 2, lastPage: 2 },
    { name: 'Empty', firstPage: 3, lastPage: 3 },
  ],
)
const notAnnotated: LoadedDocument = { ...makeDoc('n', ['TP53'], {}, {}), annotation: undefined, status: 'ready' }

const ids = (targets: FlameTarget[]) => targets.map((t) => t.id)
const allTicked = (targets: FlameTarget[]) => new Set(ids(targets))

describe('Flame targets', () => {
  it('makes one target per annotated document and one per sheet of a workbook', () => {
    const docs = flameTargets([a, notAnnotated, book, m])
    expect(docs.map((d) => [d.doc.info.id, d.isWorkbook])).toEqual([
      ['a', false],
      ['w', true],
      ['m', false],
    ])
    const targets = allTargets(docs)
    expect(ids(targets)).toEqual(['a', 'w#0', 'w#1', 'w#2', 'm'])
    expect(targets.map((t) => t.name)).toEqual(['paper.pdf', 'book.xlsx › Up', 'book.xlsx › Down', 'book.xlsx › Empty', 'mouse.pdf'])
    expect(targets[1].section).toEqual({ name: 'Up', firstPage: 0, lastPage: 1 })
    expect(targets[0].section).toBeNull()
  })

  it('collects the gene candidates of each target only (ambiguous included, other categories left out)', () => {
    const targets = allTargets(flameTargets([a, book]))
    expect(targets[0].geneKeys).toEqual([refKey(TP53), refKey(PTGS2), refKey(MT_CO2)])
    expect(targets[1].geneKeys).toEqual([refKey(TP53), refKey(PTGS2)])
    expect(targets[2].geneKeys).toEqual([refKey(MT_CO2)])
    expect(targets[3].geneKeys).toEqual([])
    expect(selectedGenesOf(targets[1], new Set([refKey(PTGS2), refKey(MT_CO2)]))).toEqual([refKey(PTGS2)])
  })

  it('groups documents by organism and picks the organism with the most selected genes as default', () => {
    const docs = flameTargets([a, m, b])
    expect(groupByOrganism(docs).map((g) => [g.taxid, g.documents.map((d) => d.doc.info.id)])).toEqual([
      [9606, ['a', 'b']],
      [10090, ['m']],
    ])
    const targets = allTargets(docs)
    expect(defaultOrganism(targets, new Set())).toBe(9606) // most targets
    expect(defaultOrganism(targets, new Set([refKey(MOUSE_TRP53)]))).toBe(10090) // most selected genes
    expect(defaultOrganism([], new Set())).toBeUndefined()
  })
})

describe('Flame lists', () => {
  it('makes one list per ticked target with only the selected genes occurring in it', () => {
    const targets = allTargets(flameTargets([a, b, m]))
    const selected = new Set([refKey(TP53), refKey(MT_CO2), refKey(ASPIRIN)])
    const plan = planFlameLists(targets, selected, new Set(['a', 'b']), 'perTarget')
    expect(flameRequestLists(plan)).toEqual([
      { name: 'paper.pdf', genes: [TP53.id, MT_CO2.id] },
      { name: 'paper.pdf (2)', genes: [TP53.id] },
    ])
    expect(plan.taxid).toBe(9606)
    expect(plan.genes).toEqual([refKey(TP53), refKey(MT_CO2)])
    expect(plan.notSent).toEqual([])
    expect(plan.tooManyLists).toBe(false)
    expect(plan.oversized).toEqual([])
  })

  it('makes one list per ticked sheet of a workbook, named "file › sheet"', () => {
    const targets = allTargets(flameTargets([book]))
    const selected = new Set([refKey(TP53), refKey(PTGS2), refKey(MT_CO2)])
    const plan = planFlameLists(targets, selected, allTicked(targets), 'perTarget')
    expect(flameRequestLists(plan)).toEqual([
      { name: 'book.xlsx › Up', genes: [TP53.id, PTGS2.id] },
      { name: 'book.xlsx › Down', genes: [MT_CO2.id] },
    ])
    // The empty sheet holds no selected gene, so it is not sent even though it is ticked.
    expect(ids(plan.ticked)).toEqual(['w#0', 'w#1'])

    const onlyDown = planFlameLists(targets, selected, new Set(['w#1']), 'perTarget')
    expect(flameRequestLists(onlyDown)).toEqual([{ name: 'book.xlsx › Down', genes: [MT_CO2.id] }])
    expect(onlyDown.notSent).toEqual([refKey(TP53), refKey(PTGS2)])
  })

  it('makes one merged list without duplicates from the ticked targets only', () => {
    const targets = allTargets(flameTargets([a, b, book]))
    const selected = new Set([refKey(TP53), refKey(PTGS2), refKey(MT_CO2)])
    const plan = planFlameLists(targets, selected, new Set(['b', 'w#0', 'w#1']), 'merged')
    expect(flameRequestLists(plan)).toEqual([{ name: MERGED_LIST_NAME, genes: [PTGS2.id, TP53.id, MT_CO2.id] }])
    expect(plan.lists[0].targets.map((t) => t.id)).toEqual(['b', 'w#0', 'w#1'])
    expect(planFlameLists(targets, new Set(), allTicked(targets), 'merged').lists).toEqual([])
  })

  it('reports mixed organisms instead of choosing one', () => {
    const targets = allTargets(flameTargets([a, m]))
    const selected = new Set([refKey(TP53), refKey(MOUSE_TRP53)])
    const mixed = planFlameLists(targets, selected, allTicked(targets), 'perTarget')
    expect(mixed.taxids).toEqual([9606, 10090])
    expect(mixed.taxid).toBeUndefined()

    const mouse = planFlameLists(targets, selected, new Set(['m']), 'perTarget')
    expect(mouse.taxid).toBe(10090)
    expect(flameRequestLists(mouse)).toEqual([{ name: 'mouse.pdf', genes: [MOUSE_TRP53.id] }])
    expect(mouse.notSent).toEqual([refKey(TP53)])
  })

  it('ignores ticked targets without selected genes, so they cannot make organisms mixed', () => {
    const targets = allTargets(flameTargets([a, m]))
    const plan = planFlameLists(targets, new Set([refKey(TP53)]), allTicked(targets), 'perTarget')
    expect(plan.taxids).toEqual([9606])
    expect(ids(plan.ticked)).toEqual(['a'])
  })

  it(`flags more than ${FLAME_MAX_LISTS} lists and lists over ${FLAME_MAX_IDS_PER_LIST} genes`, () => {
    const docs = Array.from({ length: FLAME_MAX_LISTS + 1 }, (_, i) => makeDoc(`d${i}`, ['TP53'], { TP53: 'p' }, { p: [TP53] }, { name: `doc${i}.pdf` }))
    const targets = allTargets(flameTargets(docs))
    const selected = new Set([refKey(TP53)])
    expect(planFlameLists(targets, selected, allTicked(targets), 'perTarget').tooManyLists).toBe(true)
    expect(planFlameLists(targets, selected, new Set(ids(targets).slice(0, FLAME_MAX_LISTS)), 'perTarget').tooManyLists).toBe(false)
    expect(planFlameLists(targets, selected, allTicked(targets), 'merged').tooManyLists).toBe(false)

    const huge: FlameTarget = {
      ...targets[0],
      id: 'huge',
      name: 'huge.tsv',
      geneKeys: Array.from({ length: FLAME_MAX_IDS_PER_LIST + 1 }, (_, i) => `9606:ENSP${i}`),
    }
    const plan = planFlameLists([huge], new Set(huge.geneKeys), new Set(['huge']), 'perTarget')
    expect(plan.oversized.map((l) => [l.name, l.genes.length])).toEqual([['huge.tsv', FLAME_MAX_IDS_PER_LIST + 1]])
  })

  it('keeps list names unique and within Flame’s length limit', () => {
    const long = `${'a'.repeat(50)}.xlsx › ${'s'.repeat(30)}`
    const short = shortenName(long)
    expect(short).toHaveLength(FLAME_MAX_NAME_CHARS)
    expect(short.endsWith('s'.repeat(10))).toBe(true)
    expect(short).toContain('…')
    const names = uniqueNames([long, long, 'x.pdf', 'X.PDF', 'organism', ' '])
    expect(names.every((n) => n.length <= FLAME_MAX_NAME_CHARS)).toBe(true)
    expect(new Set(names.map((n) => n.toLowerCase())).size).toBe(names.length)
    expect(names[1].endsWith(' (2)')).toBe(true)
    expect(names.slice(2)).toEqual(['x.pdf', 'X.PDF (2)', 'organism (2)', 'Document'])
  })
})
