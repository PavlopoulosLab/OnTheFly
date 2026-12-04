// "Parameters used": what produced the results a view shows. For each document (or sheet) in the view's scope:
// the annotation run (organism, entity types, tagger, when, how long, results, how the text was obtained);
// plus the settings of the view itself (scope, category tab, sorting, chart options…). Kept as plain data so
// that it can be shown, copied as text (e.g. for a methods section) and tested.
import { CATEGORIES } from '../categories'
import { organismName } from '../components/docState'
import { targetName } from '../sections'
import { groupEntities } from '../tables/grouping'
import type { AppConfig, DocumentSection, LoadedDocument, Organism } from '../types'
import { displayVersion } from '../version'

export type { AnnotationRun } from '../types'

export interface ParamItem {
  label: string
  value: string
}

export interface DocumentRun {
  name: string
  status: 'annotated' | 'annotating' | 'not annotated' | 'failed'
  textSource: string
  organism: string
  entityTypes: string
  annotatedAt: string
  annotatedAtIso: string
  duration: string
  pages: number
  matches: number
  entities: number
  ambiguous: number
  warnings: string[]
}

export interface RunReport {
  /** Settings shared by every document in scope (tagger, software, and entity types / organism when equal). */
  common: ParamItem[]
  documents: DocumentRun[]
  /** Settings of the view (Document / Entities / Statistics). */
  view: ParamItem[]
}

const OCR_ENGINE = 'RapidOCR with PP-OCRv6 models'

/** How the text that was annotated was obtained. */
export function textSource(doc: LoadedDocument): string {
  const ocr = doc.info.warnings.some((w) => w.startsWith('OCR was used'))
  switch (doc.info.sourceFormat) {
    case 'pdf':
      return ocr ? `PDF text layer; pages without text read by OCR (${OCR_ENGINE})` : 'PDF text layer'
    case 'office':
      return ocr ? `Converted to PDF by LibreOffice; OCR (${OCR_ENGINE}) for pages without text` : 'Converted to PDF by LibreOffice'
    case 'postscript':
      return ocr ? `Converted to PDF by Ghostscript; OCR (${OCR_ENGINE})` : 'Converted to PDF by Ghostscript'
    case 'image':
      return `OCR (${OCR_ENGINE})`
    case 'table':
      return 'Spreadsheet cells (read with python-calamine), laid out as tables'
    case 'xml':
      return 'XML text, laid out on pages'
    default:
      return 'Plain text, laid out on pages'
  }
}

export function entityTypesLabel(keys: readonly string[] | undefined): string {
  if (!keys || keys.length === 0) return '–'
  const labels = CATEGORIES.filter((c) => keys.includes(c.key)).map((c) => c.label)
  return labels.length === CATEGORIES.length ? `All ${labels.length}: ${labels.join(', ')}` : labels.join(', ')
}

export function formatDuration(ms: number): string {
  if (ms < 1000) return `${Math.max(0, Math.round(ms))} ms`
  const s = ms / 1000
  return s < 60 ? `${s.toFixed(1)} s` : `${Math.floor(s / 60)} min ${Math.round(s % 60)} s`
}

/** Matches, distinct entities and ambiguous matches of a document, or of one of its sheets. */
export function countResults(doc: LoadedDocument, section: DocumentSection | null) {
  const ann = doc.annotation
  if (!ann) return { matches: 0, entities: 0, ambiguous: 0, pages: section ? section.lastPage - section.firstPage + 1 : doc.pageTexts?.length ?? 0 }
  const first = section?.firstPage ?? 0
  const last = section?.lastPage ?? ann.pages.length - 1
  let matches = 0
  for (let p = first; p <= last && p < ann.pages.length; p++) matches += ann.pages[p].matches.length
  // Entities as in the tables: synonyms of one entity count once; an ambiguous match counts as one entry.
  const groups = groupEntities([doc], doc.info.id, section)
  const ambiguous = groups.filter((g) => g.ambiguous).length
  return { matches, entities: groups.length, ambiguous, pages: last - first + 1 }
}

export function documentRun(doc: LoadedDocument, section: DocumentSection | null, organisms: Organism[]): DocumentRun {
  const status: DocumentRun['status'] =
    doc.status === 'annotated' && doc.annotation
      ? 'annotated'
      : doc.status === 'annotating'
        ? 'annotating'
        : doc.status === 'error'
          ? 'failed'
          : 'not annotated'
  const counts = countResults(doc, section)
  const taxid = doc.annotation ? doc.taxid : doc.organism
  const at = doc.run ? new Date(doc.run.at) : null
  return {
    name: targetName(doc.info, section),
    status,
    textSource: textSource(doc),
    organism: taxid !== undefined ? `${organismName(organisms, taxid)} (NCBI taxonomy ${taxid})` : '–',
    entityTypes: entityTypesLabel(doc.annotation ? doc.categories : undefined),
    annotatedAt: at ? at.toLocaleString() : '–',
    annotatedAtIso: at ? at.toISOString() : '',
    duration: doc.run ? `${formatDuration(doc.run.ms)}${doc.run.requests > 1 ? ` (${doc.run.requests} requests)` : ''}` : '–',
    pages: counts.pages,
    matches: counts.matches,
    entities: counts.entities,
    ambiguous: counts.ambiguous,
    warnings: doc.annotation?.warnings ?? [],
  }
}

/**
 * The report of a view. `docs` are the documents in its scope; `section` is the sheet when the scope is one
 * sheet of the (single) document.
 */
export function runReport(
  docs: LoadedDocument[],
  section: DocumentSection | null,
  organisms: Organism[],
  config: AppConfig | null,
  view: ParamItem[],
): RunReport {
  const documents = docs.map((d) => documentRun(d, docs.length === 1 ? section : null, organisms))
  const common: ParamItem[] = []
  const done = documents.filter((d) => d.status === 'annotated')
  const sameTypes = done.length > 0 && done.every((d) => d.entityTypes === done[0].entityTypes)
  const sameOrganism = done.length > 0 && done.every((d) => d.organism === done[0].organism)
  if (documents.length > 1 && sameOrganism) common.push({ label: 'Organism', value: done[0].organism })
  if (documents.length > 1 && sameTypes) common.push({ label: 'Entity types', value: done[0].entityTypes })
  const tagger = (config?.taggerUrl ?? 'https://tagger.jensenlab.org').replace(/\/$/, '')
  common.push({ label: 'Entity recognition', value: `JensenLab tagger (${tagger}), dictionary-based; exact text offsets` })
  common.push({ label: 'Gene/protein names', value: 'STRING (https://string-db.org)' })
  common.push({ label: 'Software', value: `OnTheFly ${displayVersion(config?.version)}`.trim() })
  return { common, documents, view }
}

/** Plain-text version (for "Copy as text"). */
export function reportText(title: string, report: RunReport): string {
  const lines = [`${title}`]
  for (const p of report.common) lines.push(`${p.label}: ${p.value}`)
  for (const d of report.documents) {
    lines.push('', `Document: ${d.name}`, `  Status: ${d.status}`, `  Text: ${d.textSource}`)
    if (!report.common.some((p) => p.label === 'Organism')) lines.push(`  Organism: ${d.organism}`)
    if (!report.common.some((p) => p.label === 'Entity types')) lines.push(`  Entity types: ${d.entityTypes}`)
    if (d.annotatedAtIso) lines.push(`  Annotated: ${d.annotatedAtIso} (${d.duration})`)
    lines.push(`  Pages: ${d.pages}; matches: ${d.matches}; entities: ${d.entities} (${d.ambiguous} ambiguous)`)
    for (const w of d.warnings) lines.push(`  Warning: ${w}`)
  }
  if (report.view.length > 0) {
    lines.push('', 'View settings:')
    for (const p of report.view) lines.push(`  ${p.label}: ${p.value}`)
  }
  return lines.join('\n') + '\n'
}

/** "Scope" line of a view: one sheet, one document or all documents. */
export function scopeItem(
  scope: 'sheet' | 'document' | 'all',
  doc: LoadedDocument | undefined,
  section: DocumentSection | null,
  docCount: number,
): ParamItem {
  const value =
    scope === 'all'
      ? `All documents (${docCount})`
      : scope === 'sheet' && doc && section
        ? `Sheet “${section.name}” of ${doc.info.name}`
        : doc
          ? `This document: ${doc.info.name}`
          : '–'
  return { label: 'Scope', value }
}

/** Documents a view covers, for runReport. */
export function docsInScope(scope: 'sheet' | 'document' | 'all', docs: LoadedDocument[], doc: LoadedDocument | undefined) {
  return scope === 'all' ? docs : doc ? [doc] : []
}

/** Settings of the Document view: which part is shown and which entity types are highlighted. */
export function documentViewParams(
  doc: LoadedDocument,
  section: DocumentSection | null,
  visible: ReadonlySet<string>,
): ParamItem[] {
  const sheets = doc.info.sections?.length ?? 0
  const annotatedTypes = doc.categories ?? []
  const shownTypes = annotatedTypes.filter((k) => visible.has(k))
  return [
    {
      label: 'Shown',
      value: section ? `Sheet “${section.name}” (pages ${section.firstPage + 1}–${section.lastPage + 1})` : sheets > 0 ? `All ${sheets} sheets` : 'Whole document',
    },
    {
      label: 'Highlighted types',
      value:
        annotatedTypes.length === 0
          ? '–'
          : shownTypes.length === annotatedTypes.length
            ? 'all annotated types'
            : shownTypes.length === 0
              ? 'none (all hidden in the legend)'
              : `${entityTypesLabel(shownTypes)} (others hidden in the legend)`,
    },
    { label: 'Hover cards', value: 'name, identifier and database links of each match' },
  ]
}
