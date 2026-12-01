import { describe, expect, it } from 'vitest'
import { refKey } from '../types'
import { alsoFoundUnambiguously, collectMentions, groupEntities, mentionsPerDocument } from './grouping'
import { ASPIRIN, CANCER, MT_CO2, PTGS2, TP53, makeDoc } from './testDocs'

const byId = (groups: ReturnType<typeof groupEntities>) => new Map(groups.map((g) => [g.id, g]))

describe('collectMentions', () => {
  it('returns every match with its exact surface text, in document order', () => {
    const a = makeDoc('a', ['TP53 and aspirin', 'more TP53'], { TP53: 'k1', aspirin: 'k2' }, { k1: [TP53], k2: [ASPIRIN] })
    const b = makeDoc('b', ['aspirin'], { aspirin: 'k2' }, { k2: [ASPIRIN] })
    const mentions = collectMentions([a, b])
    expect(mentions).toEqual([
      { docId: 'a', page: 0, start: 0, end: 4, key: 'k1', surface: 'TP53' },
      { docId: 'a', page: 0, start: 9, end: 16, key: 'k2', surface: 'aspirin' },
      { docId: 'a', page: 1, start: 5, end: 9, key: 'k1', surface: 'TP53' },
      { docId: 'b', page: 0, start: 0, end: 7, key: 'k2', surface: 'aspirin' },
    ])
  })

  it('skips documents without annotation or page texts', () => {
    const done = makeDoc('a', ['TP53'], { TP53: 'k1' }, { k1: [TP53] })
    const noAnnotation = { ...makeDoc('b', ['TP53'], { TP53: 'k1' }, { k1: [TP53] }), annotation: undefined, status: 'ready' as const }
    const noTexts = { ...makeDoc('c', ['TP53'], { TP53: 'k1' }, { k1: [TP53] }), pageTexts: undefined }
    expect(collectMentions([done, noAnnotation, noTexts]).map((m) => m.docId)).toEqual(['a'])
  })
})

describe('groupEntities', () => {
  it('groups synonyms that share a key into one row with surface counts', () => {
    const doc = makeDoc('a', ['p53 binds DNA. TP53 is mutated. p53 again, p53.'], { p53: 'k1', TP53: 'k1' }, { k1: [TP53] })
    const groups = groupEntities([doc])
    expect(groups).toHaveLength(1)
    const [g] = groups
    expect(g.id).toBe(refKey(TP53))
    expect(g.ambiguous).toBe(false)
    expect(g.candidates).toEqual([TP53])
    expect(g.categories).toEqual(['protein'])
    expect(g.surfaces).toEqual([
      { text: 'p53', count: 3 },
      { text: 'TP53', count: 1 },
    ])
    expect(g.mentions.map((m) => m.surface)).toEqual(['p53', 'TP53', 'p53', 'p53'])
    expect(g.docIds).toEqual(['a'])
  })

  it('merges different keys and documents that resolve to the same identifier', () => {
    const a = makeDoc('a', ['TP53 here'], { TP53: 'keyA' }, { keyA: [TP53] })
    const b = makeDoc('b', ['cellular tumor antigen there', 'p53'], { 'cellular tumor antigen': 'keyB', p53: 'keyC' }, { keyB: [TP53], keyC: [TP53] })
    const groups = groupEntities([a, b])
    expect(groups).toHaveLength(1)
    const [g] = groups
    expect(g.mentions).toHaveLength(3)
    expect(g.docIds).toEqual(['a', 'b'])
    expect(new Set(g.mentions.map((m) => m.key))).toEqual(new Set(['keyA', 'keyB', 'keyC']))
    expect(Object.fromEntries(mentionsPerDocument(g))).toEqual({ a: 1, b: 2 })
  })

  it('groups ambiguous keys by candidate set, independent of key and candidate order', () => {
    const a = makeDoc('a', ['COX-2 and COX2'], { 'COX-2': 'k1', COX2: 'k2' }, { k1: [PTGS2, MT_CO2], k2: [MT_CO2, PTGS2] })
    const b = makeDoc('b', ['COX-2 again'], { 'COX-2': 'other' }, { other: [MT_CO2, PTGS2] })
    const groups = groupEntities([a, b])
    expect(groups).toHaveLength(1)
    const [g] = groups
    expect(g.ambiguous).toBe(true)
    expect(g.id).toBe('amb:' + [refKey(PTGS2), refKey(MT_CO2)].sort().join('|'))
    expect(g.candidates.map(refKey).sort()).toEqual([refKey(PTGS2), refKey(MT_CO2)].sort())
    expect(g.surfaces).toEqual([
      { text: 'COX-2', count: 2 },
      { text: 'COX2', count: 1 },
    ])
    expect(g.docIds).toEqual(['a', 'b'])
  })

  it('keeps ambiguous and unambiguous matches of the same identifier in separate rows', () => {
    const doc = makeDoc('a', ['PTGS2 and COX-2'], { PTGS2: 'k1', 'COX-2': 'k2' }, { k1: [PTGS2], k2: [PTGS2, MT_CO2] })
    const groups = byId(groupEntities([doc]))
    expect(groups.size).toBe(2)
    expect(groups.get(refKey(PTGS2))!.mentions).toHaveLength(1)
    const amb = [...groups.values()].find((g) => g.ambiguous)!
    expect(amb.mentions).toHaveLength(1)
  })

  it('lists the distinct categories of mixed-category ambiguous candidates', () => {
    const doc = makeDoc('a', ['ASA'], { ASA: 'k' }, { k: [ASPIRIN, TP53, CANCER] })
    const [g] = groupEntities([doc])
    expect(g.ambiguous).toBe(true)
    expect(g.categories).toEqual(['protein', 'chemical', 'disease'])
  })

  it('treats duplicate candidates of one key as a single, unambiguous candidate', () => {
    const doc = makeDoc('a', ['TP53'], { TP53: 'k' }, { k: [TP53, { ...TP53 }] })
    const [g] = groupEntities([doc])
    expect(g.ambiguous).toBe(false)
    expect(g.id).toBe(refKey(TP53))
  })

  it('ignores matches whose key has no (known) candidates', () => {
    const doc = makeDoc('a', ['TP53 and FOO'], { TP53: 'k1', FOO: 'missing' }, { k1: [TP53] })
    const unknown = makeDoc('b', ['BAR'], { BAR: 'k' }, { k: [{ type: -999, id: 'x' }] })
    expect(groupEntities([doc, unknown]).map((g) => g.id)).toEqual([refKey(TP53)])
  })

  it('restricts the result to one document when scoped', () => {
    const a = makeDoc('a', ['TP53 TP53 aspirin'], { TP53: 'k1', aspirin: 'k2' }, { k1: [TP53], k2: [ASPIRIN] })
    const b = makeDoc('b', ['TP53'], { TP53: 'x' }, { x: [TP53] })
    const scoped = groupEntities([a, b], 'b')
    expect(scoped).toHaveLength(1)
    expect(scoped[0].mentions).toHaveLength(1)
    expect(scoped[0].docIds).toEqual(['b'])
    expect(groupEntities([a, b], null).find((g) => g.id === refKey(TP53))!.mentions).toHaveLength(3)
    expect(groupEntities([a, b], undefined)).toHaveLength(2)
    expect(groupEntities([a, b], 'nope')).toEqual([])
  })

  it('restricts the result to one worksheet when a section is given with the document', () => {
    const sheets = [
      { name: 'Genes', firstPage: 0, lastPage: 1 },
      { name: 'Drugs', firstPage: 2, lastPage: 2 },
    ]
    const book = makeDoc('x', ['TP53', 'TP53 aspirin', 'aspirin'], { TP53: 'p', aspirin: 'c' }, { p: [TP53], c: [ASPIRIN] }, { sections: sheets })
    const other = makeDoc('o', ['aspirin TP53'], { TP53: 'p', aspirin: 'c' }, { p: [TP53], c: [ASPIRIN] })

    const genes = byId(groupEntities([book, other], 'x', sheets[0]))
    expect(genes.get(refKey(TP53))!.mentions.map((m) => m.page)).toEqual([0, 1])
    expect(genes.get(refKey(ASPIRIN))!.mentions.map((m) => m.page)).toEqual([1])

    const drugs = groupEntities([book, other], 'x', sheets[1])
    expect(drugs.map((g) => g.id)).toEqual([refKey(ASPIRIN)])
    expect(drugs[0].mentions.map((m) => [m.docId, m.page])).toEqual([['x', 2]])

    // null section = whole document; a section without a document scope is ignored.
    expect(groupEntities([book, other], 'x', null).flatMap((g) => g.mentions)).toHaveLength(4)
    expect(groupEntities([book, other], null, sheets[1]).flatMap((g) => g.mentions)).toHaveLength(6)
  })

  it('orders surfaces by count, ties by first appearance, and collapses whitespace in surfaces', () => {
    const doc = makeDoc(
      'a',
      ['beta catenin, CTNNB1, beta\ncatenin, CTNNB1, b-catenin'],
      { 'beta catenin': 'k', 'beta\ncatenin': 'k', CTNNB1: 'k', 'b-catenin': 'k' },
      { k: [{ type: 9606, id: 'ENSP00000344456' }] },
    )
    const [g] = groupEntities([doc])
    expect(g.surfaces).toEqual([
      { text: 'beta catenin', count: 2 },
      { text: 'CTNNB1', count: 2 },
      { text: 'b-catenin', count: 1 },
    ])
    // Mentions keep the exact page text.
    expect(g.mentions.map((m) => m.surface)).toContain('beta\ncatenin')
  })

  it('returns groups in order of first mention and mentions in document order', () => {
    const a = makeDoc('a', ['aspirin', 'TP53 aspirin'], { aspirin: 'c', TP53: 'p' }, { c: [ASPIRIN], p: [TP53] })
    const b = makeDoc('b', ['aspirin'], { aspirin: 'c' }, { c: [ASPIRIN] })
    const groups = groupEntities([a, b])
    expect(groups.map((g) => g.id)).toEqual([refKey(ASPIRIN), refKey(TP53)])
    expect(groups[0].mentions.map((m) => [m.docId, m.page, m.start])).toEqual([
      ['a', 0, 0],
      ['a', 1, 5],
      ['b', 0, 0],
    ])
  })
})

describe('alsoFoundUnambiguously', () => {
  it('flags ambiguous candidates that also occur unambiguously', () => {
    const doc = makeDoc('a', ['PTGS2 and COX-2'], { PTGS2: 'k1', 'COX-2': 'k2' }, { k1: [PTGS2], k2: [PTGS2, MT_CO2] })
    const groups = groupEntities([doc])
    const amb = groups.find((g) => g.ambiguous)!
    const also = alsoFoundUnambiguously(groups)
    expect([...also.keys()]).toEqual([amb.id])
    expect([...also.get(amb.id)!]).toEqual([refKey(PTGS2)])
  })

  it('respects the scope: an unambiguous match in another document does not count', () => {
    const a = makeDoc('a', ['COX-2'], { 'COX-2': 'k' }, { k: [PTGS2, MT_CO2] })
    const b = makeDoc('b', ['PTGS2'], { PTGS2: 'k' }, { k: [PTGS2] })
    expect(alsoFoundUnambiguously(groupEntities([a, b], 'a')).size).toBe(0)
    expect(alsoFoundUnambiguously(groupEntities([a, b], null)).size).toBe(1)
  })
})
