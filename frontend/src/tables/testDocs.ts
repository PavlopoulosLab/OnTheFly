// Test fixtures shared by the tables and Flame tests (not imported by the app).

import type { DocumentSection, EntityRef, LoadedDocument, Match } from '../types'

/**
 * Builds an annotated document. Each page is plain text; every occurrence of each `terms` surface becomes a match
 * with the given key (case-sensitive, whole words only). `sections` makes it a spreadsheet with those worksheets.
 */
export function makeDoc(
  id: string,
  pages: string[],
  terms: Record<string, string>,
  entities: Record<string, EntityRef[]>,
  opts: { name?: string; taxid?: number; sections?: DocumentSection[] } = {},
): LoadedDocument {
  const annotationPages = pages.map((text) => {
    const matches: Match[] = []
    for (const [surface, key] of Object.entries(terms)) {
      const re = new RegExp(`(?<![\\w-])${surface.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`, 'g')
      for (const m of text.matchAll(re)) matches.push({ start: m.index!, end: m.index! + surface.length, key })
    }
    return { matches: matches.sort((a, b) => a.start - b.start) }
  })
  return {
    info: {
      id,
      name: opts.name ?? `${id}.pdf`,
      pdfUrl: `/api/documents/${id}/pdf`,
      sizeBytes: 1000,
      sourceFormat: opts.sections ? 'table' : 'pdf',
      warnings: [],
      ...(opts.sections ? { sections: opts.sections } : {}),
    },
    status: 'annotated',
    pageTexts: pages,
    annotation: { pages: annotationPages, entities, warnings: [] },
    taxid: opts.taxid ?? 9606,
    categories: ['protein', 'chemical', 'disease'],
  }
}

export const TP53: EntityRef = { type: 9606, id: 'ENSP00000269305' }
export const PTGS2: EntityRef = { type: 9606, id: 'ENSP00000356438' }
export const MT_CO2: EntityRef = { type: 9606, id: 'ENSP00000354876' }
export const ASPIRIN: EntityRef = { type: -1, id: 'CIDs00002244' }
export const CANCER: EntityRef = { type: -26, id: 'DOID:162' }
