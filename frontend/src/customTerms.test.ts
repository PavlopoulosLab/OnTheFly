import { describe, expect, it } from 'vitest'
import { needsAnnotation } from './components/docState'
import { addCustomMatches, CUSTOM_TYPE, parseTerms, termsPattern, termsSignature } from './customTerms'
import { makeDoc, TP53 } from './tables/testDocs'
import type { AnnotateResponse } from './types'

describe('custom terms', () => {
  it('reads one term per line, skipping blanks, comments and duplicates', () => {
    expect(parseTerms('MyGene1\n\n# a comment\n  cell   senescence \nmygene1\n')).toEqual(['MyGene1', 'cell senescence'])
  })

  it('matches whole words in any case, longest first, and never over a tagger match', () => {
    const text = 'TP53 and mygene1 drive Cell Senescence; MyGene10 is different. cell senescence.'
    const ann: AnnotateResponse = { pages: [{ matches: [{ start: 0, end: 4, key: 'p' }] }], entities: { p: [TP53] }, warnings: [] }
    const out = addCustomMatches(ann, [text], ['MyGene1', 'cell senescence', 'TP53', 'cell'])
    const found = out.pages[0].matches.map((m) => [text.slice(m.start, m.end), m.key])
    expect(found).toEqual([
      ['TP53', 'p'], // the tagger's match wins; no custom match on top of it
      ['mygene1', 'custom:mygene1'],
      ['Cell Senescence', 'custom:cell senescence'],
      ['cell senescence', 'custom:cell senescence'],
    ])
    expect(out.entities['custom:mygene1']).toEqual([{ type: CUSTOM_TYPE, id: 'MyGene1' }])
    expect(termsPattern([])).toBeNull()
  })

  it('makes documents stale when the term list changes', () => {
    const doc = { ...makeDoc('d', ['x'], {}, {}), categories: ['protein' as const, 'custom' as const], customTerms: termsSignature(['a']) }
    const settings = { taxid: 9606, categories: ['protein' as const, 'custom' as const] }
    expect(needsAnnotation(doc, { ...settings, customTerms: termsSignature(['a']) })).toBe(false)
    expect(needsAnnotation(doc, { ...settings, customTerms: termsSignature(['a', 'b']) })).toBe(true)
  })
})
