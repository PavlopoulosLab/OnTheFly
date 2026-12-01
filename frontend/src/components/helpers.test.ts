import { describe, expect, it } from 'vitest'
import { DEFAULT_CATEGORIES } from '../categories'
import type { AnnotateResponse, LoadedDocument, Organism } from '../types'
import {
  countsByCategory,
  filterOrganisms,
  needsAnnotation,
  organismLabel,
  proteinIdsByTaxid,
  pruneSelection,
  sameCategories,
  toggleKeys,
} from './docState'
import { extensionOf, formatBytes, validateFiles } from './files'
import { parseHash } from './route'

const config = { maxFiles: 3, maxFileMB: 1, acceptedExtensions: ['.pdf', '.txt', '.docx'] }
const file = (name: string, size = 100) => ({ name, size })

describe('validateFiles', () => {
  it('accepts supported files within the limits', () => {
    const { accepted, rejected } = validateFiles([file('a.pdf'), file('B.TXT')], config, 0)
    expect(accepted.map((f) => f.name)).toEqual(['a.pdf', 'B.TXT'])
    expect(rejected).toEqual([])
  })

  it('rejects unsupported, extension-less, empty and oversized files with a reason', () => {
    const { accepted, rejected } = validateFiles(
      [file('virus.exe'), file('README'), file('empty.pdf', 0), file('big.pdf', 2 * 1024 * 1024)],
      config,
      0,
    )
    expect(accepted).toEqual([])
    expect(rejected.map((r) => r.name)).toEqual(['virus.exe', 'README', 'empty.pdf', 'big.pdf'])
    expect(rejected[0].reason).toMatch(/\.exe files are not supported/)
    expect(rejected[3].reason).toMatch(/limit is 1 MB/)
  })

  it('enforces the document limit, counting documents already loaded', () => {
    const { accepted, rejected } = validateFiles([file('1.pdf'), file('2.pdf'), file('3.pdf')], config, 1)
    expect(accepted.map((f) => f.name)).toEqual(['1.pdf', '2.pdf'])
    expect(rejected).toHaveLength(1)
    expect(rejected[0].reason).toMatch(/At most 3 documents/)
  })

  it('extracts extensions and formats sizes', () => {
    expect(extensionOf('paper.v2.PDF')).toBe('.pdf')
    expect(extensionOf('.hidden')).toBe('')
    expect(extensionOf('noext')).toBe('')
    expect(formatBytes(512)).toBe('512 B')
    expect(formatBytes(1536)).toBe('1.5 KB')
    expect(formatBytes(3 * 1024 * 1024)).toBe('3.0 MB')
  })
})

describe('parseHash', () => {
  it('maps hashes to routes, defaulting to annotate', () => {
    expect(parseHash('')).toBe('annotate')
    expect(parseHash('#/help')).toBe('help')
    expect(parseHash('#/About')).toBe('about')
    expect(parseHash('#help')).toBe('help')
    expect(parseHash('#/unknown')).toBe('annotate')
  })
})

const annotation: AnnotateResponse = {
  pages: [{ matches: [{ start: 0, end: 4, key: 'k1' }, { start: 9, end: 16, key: 'k2' }, { start: 20, end: 25, key: 'k3' }] }],
  entities: {
    k1: [{ type: 9606, id: 'ENSP1' }],
    k2: [{ type: -1, id: 'CIDs00002244' }],
    k3: [
      { type: 9606, id: 'ENSP2' },
      { type: -26, id: 'DOID:162' },
    ],
  },
  warnings: [],
}

const doc = (patch: Partial<LoadedDocument> = {}): LoadedDocument => ({
  info: { id: 'd1', name: 'd1.pdf', pdfUrl: '/x', sizeBytes: 1, sourceFormat: 'pdf', warnings: [] },
  status: 'ready',
  ...patch,
})

describe('document state helpers', () => {
  const settings = { taxid: 9606, categories: DEFAULT_CATEGORIES }

  it('decides when a document needs (re-)annotation', () => {
    expect(needsAnnotation(doc(), settings)).toBe(false) // no text yet
    expect(needsAnnotation(doc({ pageTexts: ['x'] }), settings)).toBe(true)
    expect(needsAnnotation(doc({ pageTexts: ['x'], status: 'annotating' }), settings)).toBe(false)
    const done = doc({ pageTexts: ['x'], status: 'annotated', taxid: 9606, categories: [...DEFAULT_CATEGORIES].reverse() })
    expect(needsAnnotation(done, settings)).toBe(false) // category order does not matter
    expect(needsAnnotation(done, { ...settings, taxid: 10090 })).toBe(true)
    expect(needsAnnotation(done, { ...settings, categories: ['protein'] })).toBe(true)
    expect(needsAnnotation(doc({ pageTexts: ['x'], status: 'error' }), settings)).toBe(true)
    expect(sameCategories(['protein', 'chemical'], ['chemical', 'protein'])).toBe(true)
  })

  it('collects protein ids per organism', () => {
    expect([...proteinIdsByTaxid([annotation])]).toEqual([[9606, ['ENSP1', 'ENSP2']]])
  })

  it('counts highlights per category', () => {
    const counts = countsByCategory(doc({ annotation }))
    expect(counts.get('protein')).toBe(2)
    expect(counts.get('chemical')).toBe(1)
    expect(counts.get('disease')).toBe(1)
  })

  it('prunes and toggles the selection immutably', () => {
    const selected = new Set(['9606:ENSP1', '9606:GONE'])
    const pruned = pruneSelection(selected, new Set(['9606:ENSP1']))
    expect([...pruned]).toEqual(['9606:ENSP1'])
    expect(pruneSelection(pruned, new Set(['9606:ENSP1']))).toBe(pruned)
    const toggled = toggleKeys(pruned, ['9606:ENSP2'], true)
    expect([...toggled]).toEqual(['9606:ENSP1', '9606:ENSP2'])
    expect([...pruned]).toEqual(['9606:ENSP1'])
    expect([...toggleKeys(toggled, ['9606:ENSP1'], false)]).toEqual(['9606:ENSP2'])
  })
})

describe('organisms', () => {
  const organisms: Organism[] = [
    { taxid: 7227, species: 'Drosophila melanogaster', common: 'Drosophila melanogaster', inFlame: true },
    { taxid: 9913, species: 'Bos taurus', common: 'Cow', inFlame: true },
    { taxid: 9606, species: 'Homo sapiens', common: 'Human', inFlame: true },
  ]

  it('labels organisms as "Species (Common) – taxid"', () => {
    expect(organismLabel(organisms[2])).toBe('Homo sapiens (Human) – 9606')
    expect(organismLabel(organisms[0])).toBe('Drosophila melanogaster – 7227')
  })

  it('filters by any word and lists model organisms first', () => {
    expect(filterOrganisms(organisms, '').map((o) => o.taxid)).toEqual([9606, 7227, 9913])
    expect(filterOrganisms(organisms, 'cow').map((o) => o.taxid)).toEqual([9913])
    expect(filterOrganisms(organisms, '960').map((o) => o.taxid)).toEqual([9606])
    expect(filterOrganisms(organisms, 'homo human').map((o) => o.taxid)).toEqual([9606])
  })
})
