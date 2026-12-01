import { describe, expect, it } from 'vitest'
import { ASPIRIN, makeDoc, MT_CO2, PTGS2, TP53 } from '../tables/testDocs'
import type { AppConfig, Organism } from '../types'
import { countResults, documentViewParams, formatDuration, reportText, runReport, scopeItem, textSource } from './runParams'

const ORGANISMS: Organism[] = [
  { taxid: 9606, species: 'Homo sapiens', common: 'Human', inFlame: true },
  { taxid: 10090, species: 'Mus musculus', common: 'Mouse', inFlame: true },
]
const CONFIG = { taggerUrl: 'https://tagger.jensenlab.org', version: '3.0.0' } as AppConfig

function paper() {
  const doc = makeDoc(
    'd1',
    ['TP53 and COX-2 with aspirin.', 'TP53 again.'],
    { TP53: 'k1', 'COX-2': 'k2', aspirin: 'k3' },
    { k1: [TP53], k2: [PTGS2, MT_CO2], k3: [ASPIRIN] },
  )
  return { ...doc, run: { at: '2026-12-01T10:00:00.000Z', ms: 2300, requests: 1, pages: 2, characters: 40 } }
}

describe('parameters used', () => {
  it('counts matches and entities as the tables group them', () => {
    expect(countResults(paper(), null)).toEqual({ matches: 4, entities: 3, ambiguous: 1, pages: 2 })
    expect(countResults(paper(), { name: 'p2', firstPage: 1, lastPage: 1 })).toEqual({ matches: 1, entities: 1, ambiguous: 0, pages: 1 })
  })

  it('describes the annotation run of one document', () => {
    const report = runReport([paper()], null, ORGANISMS, CONFIG, [scopeItem('document', paper(), null, 1)])
    const [d] = report.documents
    expect(d.organism).toBe('Homo sapiens (Human) (NCBI taxonomy 9606)')
    expect(d.entityTypes).toBe('Gene / protein, Chemical compound, Disease')
    expect(d.duration).toBe('2.3 s')
    expect(d.textSource).toBe('PDF text layer')
    expect(report.common.map((p) => p.label)).toEqual(['Entity recognition', 'Gene/protein names', 'Software'])
    expect(report.common[2].value).toBe('OnTheFly 3.0.0')
    expect(report.view).toEqual([{ label: 'Scope', value: 'This document: d1.pdf' }])
  })

  it('shows shared settings once for several documents, and differences per document', () => {
    const mouse = { ...paper(), info: { ...paper().info, id: 'd2', name: 'mouse.pdf' }, taxid: 10090 }
    const report = runReport([paper(), mouse], null, ORGANISMS, CONFIG, [])
    expect(report.common[0]).toEqual({ label: 'Entity types', value: 'Gene / protein, Chemical compound, Disease' })
    expect(report.common.some((p) => p.label === 'Organism')).toBe(false)
    expect(report.documents.map((d) => d.organism)).toEqual([
      'Homo sapiens (Human) (NCBI taxonomy 9606)',
      'Mus musculus (Mouse) (NCBI taxonomy 10090)',
    ])
  })

  it('reports OCR as the text source of images and scanned PDFs', () => {
    const image = { ...paper(), info: { ...paper().info, sourceFormat: 'image' as const } }
    expect(textSource(image)).toMatch(/^OCR \(RapidOCR/)
    const scan = { ...paper(), info: { ...paper().info, warnings: ['OCR was used: recognition errors are possible.'] } }
    expect(textSource(scan)).toMatch(/PDF text layer; pages without text read by OCR/)
  })

  it('lists the view settings of the Document view', () => {
    const items = documentViewParams(paper(), null, new Set(['protein']))
    expect(items[0]).toEqual({ label: 'Shown', value: 'Whole document' })
    expect(items[1].value).toBe('Gene / protein (others hidden in the legend)')
    expect(documentViewParams(paper(), null, new Set(['protein', 'chemical', 'disease']))[1].value).toBe('all annotated types')
  })

  it('copies as plain text', () => {
    const text = reportText('Parameters', runReport([paper()], null, ORGANISMS, CONFIG, [{ label: 'Sorted by', value: 'Mentions' }]))
    expect(text).toContain('Document: d1.pdf')
    expect(text).toContain('Annotated: 2026-12-01T10:00:00.000Z (2.3 s)')
    expect(text).toContain('matches: 4; entities: 3 (1 ambiguous)')
    expect(text).toContain('  Sorted by: Mentions')
  })

  it('formats durations', () => {
    expect(formatDuration(450)).toBe('450 ms')
    expect(formatDuration(65_000)).toBe('1 min 5 s')
  })
})
