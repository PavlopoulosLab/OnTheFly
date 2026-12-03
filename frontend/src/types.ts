// Shared contract between the web app and the FastAPI server (see docs/ARCHITECTURE.md).
// The server's JSON must match these shapes exactly.

/** Category keys; see categories.ts for codes, labels and colours. */
export type CategoryKey =
  | 'protein'
  | 'chemical'
  | 'organism'
  | 'go_bp'
  | 'go_cc'
  | 'go_mf'
  | 'tissue'
  | 'disease'
  | 'environment'
  | 'apo'
  | 'fypo'
  | 'mpheno'
  | 'nbo'
  | 'mammalian_phenotype'
  /** The user's own terms (custom term list), matched in the browser. */
  | 'custom'

/** One candidate entity: tagger type code (organism taxid for proteins, negative for other categories) + identifier. */
export interface EntityRef {
  type: number
  id: string
}

/** One match in a page's text. Offsets are JavaScript (UTF-16) string indices into the page text, end exclusive. */
export interface Match {
  start: number
  end: number
  /** Key into AnnotateResponse.entities. */
  key: string
}

export interface PageAnnotation {
  matches: Match[]
}

export interface AnnotateRequest {
  /** NCBI taxonomy id of the organism whose genes/proteins are tagged. */
  taxid: number
  categories: CategoryKey[]
  /** One string per PDF page, built from pdf.js textContent: item.str + (item.hasEOL ? '\n' : ''). */
  pages: string[]
  /** Index of pages[0] in the document, when a long document is sent in several requests. */
  pageOffset?: number
}

export interface AnnotateResponse {
  /** Same length and order as AnnotateRequest.pages; matches sorted by start. */
  pages: PageAnnotation[]
  /** Candidates per match key. More than one candidate = ambiguous match. */
  entities: Record<string, EntityRef[]>
  warnings: string[]
}

export type SourceFormat =
  | 'pdf'
  | 'office'
  | 'text'
  | 'table'
  | 'xml'
  | 'image'
  | 'postscript'

/**
 * A named part of a document, currently one worksheet of a spreadsheet. Each sheet starts on a new
 * PDF page; pages are 0-based and inclusive (same index as LoadedDocument.pageTexts).
 */
export interface DocumentSection {
  name: string
  firstPage: number
  lastPage: number
}

export interface DocumentInfo {
  id: string
  /** Original file name, or the name given to pasted text. */
  name: string
  /** URL of the converted PDF, e.g. /api/documents/<id>/pdf */
  pdfUrl: string
  sizeBytes: number
  sourceFormat: SourceFormat
  /** e.g. "OCR was used: recognition errors are possible." */
  warnings: string[]
  /**
   * Worksheets of a spreadsheet (.xlsx/.xls/.ods), in workbook order, hidden and empty sheets left out.
   * Absent or empty for every other format. Shown as sheet tabs inside the document's tab.
   */
  sections?: DocumentSection[]
}

/** One bundled example file (GET /api/examples). */
export interface ExampleFile {
  /** File name, also the id used in URLs, e.g. "excel_multi_sheet.xlsx". */
  file: string
  /** Label shown to users, e.g. "MS Excel (*.xlsx) example (multiple sheets)". */
  label: string
  group: 'PDF' | 'Office text' | 'Spreadsheet' | 'Text' | 'Image'
  sizeBytes: number
  /** Optional converter this example needs; null if it works on every server. */
  needs: 'libreoffice' | 'ocr' | 'ghostscript' | null
  /** False when the needed converter is not installed on this server (then it can be downloaded but not opened). */
  available: boolean
  /** Download link, e.g. /api/examples/excel_multi_sheet.xlsx */
  downloadUrl: string
}

export interface AppConfig {
  maxFileMB: number
  /** Limits for office texts (.doc, .docx, .odt, .rtf) and spreadsheets; absent on older servers. */
  maxOfficeMB?: number
  maxSpreadsheetMB?: number
  /** Time limits (seconds) of converting and of annotating one document. */
  convertTimeoutS?: number
  annotateTimeoutS?: number
  maxFiles: number
  /** Lower-case extensions with the dot, e.g. [".pdf", ".docx", ...] */
  acceptedExtensions: string[]
  /** Which optional converters are installed on this server. */
  converters: { libreoffice: boolean; ocr: boolean; ghostscript: boolean }
  flameUrl: string
  taggerUrl: string
  version: string
  /** Uploaded files and their PDFs are deleted after this many hours. */
  retentionHours: number
}

export interface Organism {
  taxid: number
  species: string
  common: string
  /** Whether Flame 3.0 supports this organism. */
  inFlame: boolean
}

export interface ProteinInfo {
  /** The identifier as returned by the tagger (e.g. ENSP00000269305). */
  id: string
  /** Preferred gene/protein name from STRING, e.g. TP53. */
  name: string
  /** One-line description from STRING. */
  annotation: string
}

export interface ResolveRequest {
  taxid: number
  ids: string[]
}

export interface ResolveResponse {
  /** Keyed by the requested id; ids STRING does not know are omitted. */
  proteins: Record<string, ProteinInfo>
}

export interface FlameList {
  name: string
  genes: string[]
}

export interface FlameRequest {
  /** NCBI taxonomy id. */
  organism: number
  lists: FlameList[]
}

export interface FlameResponse {
  /** Link to the new Flame workspace; open it in a new tab. */
  url: string
  workspace: string
  lists: { name: string; size?: number }[]
}

// ---------------------------------------------------------------------------
// Client-side state (owned by App.tsx, passed down to viewer, tables and Flame panel)
// ---------------------------------------------------------------------------

export type DocumentStatus = 'uploading' | 'ready' | 'annotating' | 'annotated' | 'error'

export interface LoadedDocument {
  info: DocumentInfo
  status: DocumentStatus
  error?: string
  /** Page texts extracted by the viewer (set once the PDF is loaded). */
  pageTexts?: string[]
  annotation?: AnnotateResponse
  /** Organism chosen for this document (asked when it is added; can be changed): genes/proteins of it are tagged. */
  organism?: number
  /** Settings used for the current annotation. */
  taxid?: number
  categories?: CategoryKey[]
  /** Custom terms the annotation used (termsSignature), when the "Custom term" category was on. */
  customTerms?: string
  /** When and how the current annotation was made (shown in "Parameters used"). */
  run?: AnnotationRun
  /** While annotating: requests done of all, when it started (ms) and the time limit (s). */
  annotateProgress?: { done: number; total: number; startedAt: number; limitS: number }
}

/** One annotation run of a document. */
export interface AnnotationRun {
  /** ISO time the annotation started. */
  at: string
  /** Duration in milliseconds. */
  ms: number
  /** Requests to the server (long documents are sent in several). */
  requests: number
  pages: number
  characters: number
}

/** Stable selection key of an entity candidate: `${type}:${id}`. */
export type RefKey = string

export function refKey(ref: EntityRef): RefKey {
  return `${ref.type}:${ref.id}`
}

export function parseRefKey(key: RefKey): EntityRef {
  const i = key.indexOf(':')
  return { type: Number(key.slice(0, i)), id: key.slice(i + 1) }
}

/** Shared by the viewer popups and the tables. */
export interface SelectionProps {
  selected: ReadonlySet<RefKey>
  /** Turn the given candidates on or off. */
  onSelect: (keys: RefKey[], on: boolean) => void
}
