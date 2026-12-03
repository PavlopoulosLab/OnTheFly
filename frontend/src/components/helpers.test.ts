import { describe, expect, it } from 'vitest'
import { DEFAULT_CATEGORIES } from '../categories'
import type { AnnotateResponse, AppConfig, ExampleFile, LoadedDocument, Organism } from '../types'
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
import {
  BUNDLED_EXAMPLES,
  checkExamples,
  exampleHref,
  fallbackExamples,
  groupExamples,
  parseExampleParam,
  stripExampleParam,
  unavailableReason,
} from './examples'
import { extensionOf, formatBytes, validateFiles } from './files'
import { parseHash, pathRedirect } from './route'
import {
  activeSectionOf,
  effectiveScope,
  nextSheetTab,
  pruneActiveSections,
  sectionIndexForFocus,
  sectionIndexForPage,
} from './sheets'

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
  it('maps hashes to routes, defaulting to the home page', () => {
    expect(parseHash('')).toBe('home')
    expect(parseHash('#/home')).toBe('home')
    expect(parseHash('#/annotate')).toBe('annotate')
    expect(parseHash('#/help')).toBe('help')
    expect(parseHash('#/About')).toBe('about')
    expect(parseHash('#help')).toBe('help')
    expect(parseHash('#/unknown')).toBe('home')
    expect(parseHash('#/annotate?example=a.pdf')).toBe('annotate')
    expect(parseHash('#/help?x=1')).toBe('help')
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

describe('example links', () => {
  it('parses one or several examples from the hash, in order and without duplicates', () => {
    expect(parseExampleParam('#/annotate?example=pdf_file_1.pdf')).toEqual(['pdf_file_1.pdf'])
    expect(parseExampleParam('#/annotate?example=a.pdf,b.xlsx')).toEqual(['a.pdf', 'b.xlsx'])
    expect(parseExampleParam('#/annotate?example=a.pdf&example=b.xlsx,a.pdf')).toEqual(['a.pdf', 'b.xlsx'])
    expect(parseExampleParam('#/annotate?example=%20a.pdf%20,,')).toEqual(['a.pdf'])
    expect(parseExampleParam('#/annotate?example=my%20file.txt')).toEqual(['my file.txt'])
    expect(parseExampleParam('#/annotate')).toEqual([])
    expect(parseExampleParam('')).toEqual([])
    expect(parseExampleParam('#/annotate?other=1')).toEqual([])
  })

  it('removes only the example parameter from the hash', () => {
    expect(stripExampleParam('#/annotate?example=a.pdf,b.xlsx')).toBe('#/annotate')
    expect(stripExampleParam('#/annotate?example=a.pdf&x=1')).toBe('#/annotate?x=1')
    expect(stripExampleParam('#/help')).toBe('#/help')
  })

  it('builds links that parse back to the same files', () => {
    const href = exampleHref('pdf_file_1.pdf', 'my file.txt')
    expect(href).toBe('#/annotate?example=pdf_file_1.pdf,my%20file.txt')
    expect(parseExampleParam(href)).toEqual(['pdf_file_1.pdf', 'my file.txt'])
  })
})

describe('examples', () => {
  const ex = (file: string, group: ExampleFile['group'], patch: Partial<ExampleFile> = {}): ExampleFile => ({
    file,
    label: file,
    group,
    sizeBytes: 1,
    needs: null,
    available: true,
    downloadUrl: `/api/examples/${file}`,
    ...patch,
  })

  it('bundles the 13 examples with the user-facing labels and groups', () => {
    expect(BUNDLED_EXAMPLES).toHaveLength(13)
    const groups = groupExamples(fallbackExamples(null))
    expect(groups.map((g) => [g.title, g.items.length])).toEqual([
      ['Example PDF Files', 2],
      ['Example Office Text (MS Word, OpenOffice, LibreOffice etc) Files', 3],
      ['Example spreadsheet (MS Excel, LibreOffice etc) files', 2],
      ['Example text files', 3],
      ['Example image files', 3],
    ])
    expect(groups[2].items.map((e) => e.label)).toEqual([
      'LibreOffice (*.ods) example (1 sheet)',
      'MS Excel (*.xlsx) example (multiple sheets)',
    ])
  })

  it('judges availability of the bundled list from the configured converters', () => {
    const converters = { libreoffice: false, ocr: true, ghostscript: false }
    const list = fallbackExamples({ converters } as AppConfig)
    expect(list.find((e) => e.file === 'msword_example.docx')!.available).toBe(false)
    expect(list.find((e) => e.file === 'wp707_dna_damage_response.png')!.available).toBe(true)
    expect(list.find((e) => e.file === 'excel_multi_sheet.xlsx')!.available).toBe(true)
  })

  it('groups in a fixed order, leaving out empty groups', () => {
    const groups = groupExamples([ex('b.png', 'Image'), ex('a.pdf', 'PDF'), ex('c.png', 'Image')])
    expect(groups.map((g) => [g.group, g.items.map((e) => e.file)])).toEqual([
      ['PDF', ['a.pdf']],
      ['Image', ['b.png', 'c.png']],
    ])
  })

  it('explains why an example cannot be opened', () => {
    expect(unavailableReason({ available: true, needs: 'libreoffice' })).toBeNull()
    expect(unavailableReason({ available: false, needs: 'libreoffice' })).toBe('needs LibreOffice on the server')
    expect(unavailableReason({ available: false, needs: 'ocr' })).toMatch(/^needs OCR .* on the server$/)
    expect(unavailableReason({ available: false, needs: null })).toBe('not available on this server')
  })

  it('refuses unknown and unavailable examples', () => {
    const list = [ex('a.pdf', 'PDF'), ex('w.docx', 'Office text', { needs: 'libreoffice', available: false, label: 'Word' })]
    const { accepted, rejected } = checkExamples(['a.pdf', 'w.docx', 'zzz'], list)
    expect(accepted).toEqual(['a.pdf'])
    expect(rejected).toEqual([
      { name: 'Word', reason: 'This example needs LibreOffice on the server.' },
      { name: 'zzz', reason: 'There is no example file with this name.' },
    ])
    expect(checkExamples(['zzz'], null).accepted).toEqual(['zzz'])
  })
})

describe('pathRedirect', () => {
  it('maps plain /help and /about paths to hash routes', () => {
    expect(pathRedirect('/help', '', '')).toBe('/#/help')
    expect(pathRedirect('/about/', '?x=1', '')).toBe('/?x=1#/about')
    expect(pathRedirect('/onthefly/help', '', '', '/onthefly/')).toBe('/onthefly/#/help')
    expect(pathRedirect('/HELP', '', '#/')).toBe('/#/help')
  })

  it('leaves other addresses alone', () => {
    expect(pathRedirect('/', '', '')).toBeNull()
    expect(pathRedirect('/help', '', '#/about')).toBeNull()
    expect(pathRedirect('/api/help', '', '')).toBeNull()
    expect(pathRedirect('/other/help', '', '', '/onthefly/')).toBeNull()
  })
})

describe('sheets', () => {
  const sections = [
    { name: 'Genes', firstPage: 0, lastPage: 1 },
    { name: 'Drugs', firstPage: 2, lastPage: 2 },
    { name: 'Notes', firstPage: 3, lastPage: 4 },
  ]
  const book = { ...doc().info, id: 'book', sections }
  const plain = doc().info

  it('resolves the active sheet, ignoring indexes that do not exist', () => {
    expect(activeSectionOf(book, 1)).toBe(sections[1])
    expect(activeSectionOf(book, null)).toBeNull()
    expect(activeSectionOf(book, undefined)).toBeNull()
    expect(activeSectionOf(book, 7)).toBeNull()
    expect(activeSectionOf(plain, 0)).toBeNull()
  })

  it('finds the sheet of a page', () => {
    expect(sectionIndexForPage(book, 0)).toBe(0)
    expect(sectionIndexForPage(book, 2)).toBe(1)
    expect(sectionIndexForPage(book, 4)).toBe(2)
    expect(sectionIndexForPage(book, 9)).toBeNull()
    expect(sectionIndexForPage(plain, 0)).toBeNull()
  })

  it('switches sheets for a mention only when the sheet shown does not contain it', () => {
    expect(sectionIndexForFocus(book, null, 3)).toBeNull() // all sheets: already visible
    expect(sectionIndexForFocus(book, 0, 1)).toBe(0)
    expect(sectionIndexForFocus(book, 0, 2)).toBe(1)
    expect(sectionIndexForFocus(book, 1, 4)).toBe(2)
    expect(sectionIndexForFocus(book, 2, 9)).toBeNull() // page in no sheet: show the whole workbook
  })

  it('moves between sheet tabs with the arrow keys, Home and End', () => {
    // Tab positions: All sheets, Genes, Drugs, Notes.
    expect(nextSheetTab(null, 3, 'ArrowRight')).toBe(0)
    expect(nextSheetTab(0, 3, 'ArrowLeft')).toBeNull()
    expect(nextSheetTab(null, 3, 'ArrowLeft')).toBe(2)
    expect(nextSheetTab(2, 3, 'ArrowRight')).toBeNull()
    expect(nextSheetTab(1, 3, 'Home')).toBeNull()
    expect(nextSheetTab(null, 3, 'End')).toBe(2)
    expect(nextSheetTab(1, 3, 'Enter')).toBeUndefined()
  })

  it('drops the sheets of removed documents', () => {
    const active = { book: 1, gone: 0 }
    const pruned = pruneActiveSections(active, [doc({ info: book })])
    expect(pruned).toEqual({ book: 1 })
    expect(pruneActiveSections(pruned, [doc({ info: book })])).toBe(pruned)
  })

  it('decides the entity scope actually used', () => {
    const sheet = sections[0]
    expect(effectiveScope('sheet', 1, true, sheet)).toBe('sheet')
    expect(effectiveScope('sheet', 2, true, null)).toBe('document')
    expect(effectiveScope('all', 2, true, sheet)).toBe('all')
    expect(effectiveScope('all', 1, true, null)).toBe('document')
    expect(effectiveScope('document', 3, false, null)).toBe('all')
  })

  it('counts highlights of one sheet only', () => {
    const pages = [
      { matches: [{ start: 0, end: 4, key: 'k1' }] },
      { matches: [] },
      { matches: [{ start: 0, end: 4, key: 'k2' }] },
      { matches: [] },
      { matches: [] },
    ]
    const workbook = doc({ info: book, annotation: { ...annotation, pages } })
    expect(countsByCategory(workbook).get('protein')).toBe(1)
    expect(countsByCategory(workbook, sections[0]).get('chemical')).toBeUndefined()
    expect(countsByCategory(workbook, sections[1]).get('chemical')).toBe(1)
    expect(countsByCategory(workbook, sections[1]).get('protein')).toBeUndefined()
  })
})

describe('short example labels on the start screen', () => {
  it('shortens the catalogue labels', async () => {
    const { shortExampleLabel } = await import('./WelcomePanel')
    expect(shortExampleLabel('MS Word (*.docx) example')).toBe('MS Word (.docx)')
    expect(shortExampleLabel('OpenOffice/LibreOffice (*.odt) example')).toBe('OpenOffice (.odt)')
    expect(shortExampleLabel('MS Excel (*.xlsx) example (multiple sheets)')).toBe('MS Excel (.xlsx), several sheets')
    expect(shortExampleLabel('LibreOffice (*.ods) example (1 sheet)')).toBe('LibreOffice (.ods), 1 sheet')
    expect(shortExampleLabel('Tab delimited text file (*.tsv)')).toBe('Tab-delimited (.tsv)')
    expect(shortExampleLabel('Simple text file (*.txt)')).toBe('Text (.txt)')
    expect(shortExampleLabel('Example image 1: DNA damage response pathway (WikiPathways WP707)')).toBe(
      'DNA damage response pathway (WP707)',
    )
    expect(shortExampleLabel('Example PDF 1')).toBe('Example PDF 1')
  })
})

describe('OCR warnings', () => {
  it('recognises documents whose text comes from OCR', async () => {
    const { ocrKind, ocrPopupNote } = await import('./OcrNotice')
    const info = (sourceFormat: string, warnings: string[] = []) =>
      ({ id: 'x', name: 'x', pdfUrl: '', sizeBytes: 1, sourceFormat, warnings }) as Parameters<typeof ocrKind>[0]
    expect(ocrKind(info('image', ['OCR was used: recognition errors are possible.']))).toBe('full')
    expect(ocrKind(info('pdf', ['OCR was used: recognition errors are possible.']))).toBe('partial')
    expect(ocrKind(info('pdf'))).toBeNull()
    expect(ocrPopupNote('full')).toContain('Read by OCR')
    expect(ocrPopupNote(null)).toBeNull()
  })
})
