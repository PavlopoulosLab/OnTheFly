// Save and reopen a whole session as one file (.onthefly.json): the documents (their PDFs, page texts and
// annotations), each document's organism, the annotation settings, the selection and the gene names. Opening
// it uploads the PDFs again (the server deletes documents after a while) and reuses the saved annotations, so
// nothing has to be annotated again.
import type { AnnotateResponse, AnnotationRun, CategoryKey, DocumentInfo, DocumentSection, LoadedDocument, ProteinInfo, RefKey } from './types'

export const SESSION_FORMAT = 'onthefly-session'
export const SESSION_VERSION = 1
export const SESSION_EXTENSION = '.onthefly.json'

export interface SessionDocument {
  name: string
  sourceFormat: DocumentInfo['sourceFormat']
  warnings: string[]
  sections?: DocumentSection[]
  organism?: number
  taxid?: number
  categories?: CategoryKey[]
  run?: AnnotationRun
  pageTexts?: string[]
  annotation?: AnnotateResponse
  /** The converted PDF, base64; absent when it could not be downloaded (e.g. it had expired). */
  pdf?: string
}

export interface SessionFile {
  format: typeof SESSION_FORMAT
  version: number
  app: string
  savedAt: string
  settings: { taxid: number; categories: CategoryKey[] }
  selected: RefKey[]
  proteinInfo: Record<string, ProteinInfo>
  documents: SessionDocument[]
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(String(r.result).replace(/^data:[^,]*,/, ''))
    r.onerror = () => reject(r.error)
    r.readAsDataURL(blob)
  })
}

export function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

/**
 * The session as JSON text. `fetchPdf` downloads a document's PDF (null when it is gone); `onProgress`
 * reports documents done.
 */
export async function buildSession(
  docs: LoadedDocument[],
  settings: { taxid: number; categories: CategoryKey[] },
  selected: ReadonlySet<RefKey>,
  proteinInfo: Record<string, ProteinInfo>,
  appVersion: string,
  fetchPdf: (doc: LoadedDocument) => Promise<Blob | null>,
  onProgress?: (done: number, total: number) => void,
): Promise<{ text: string; missingPdfs: string[] }> {
  const documents: SessionDocument[] = []
  const missingPdfs: string[] = []
  for (const [i, d] of docs.entries()) {
    const blob = await fetchPdf(d).catch(() => null)
    if (!blob) missingPdfs.push(d.info.name)
    documents.push({
      name: d.info.name,
      sourceFormat: d.info.sourceFormat,
      warnings: d.info.warnings,
      ...(d.info.sections?.length ? { sections: d.info.sections } : {}),
      organism: d.organism,
      taxid: d.taxid,
      categories: d.categories,
      run: d.run,
      pageTexts: d.pageTexts,
      annotation: d.annotation,
      ...(blob ? { pdf: await blobToBase64(blob) } : {}),
    })
    onProgress?.(i + 1, docs.length)
  }
  // Only the gene names the session needs.
  const used = new Set(documents.flatMap((d) => Object.values(d.annotation?.entities ?? {}).flat().map((r) => r.id)))
  const session: SessionFile = {
    format: SESSION_FORMAT,
    version: SESSION_VERSION,
    app: `OnTheFly ${appVersion}`.trim(),
    savedAt: new Date().toISOString(),
    settings,
    selected: [...selected],
    proteinInfo: Object.fromEntries(Object.entries(proteinInfo).filter(([id]) => used.has(id))),
    documents,
  }
  return { text: JSON.stringify(session), missingPdfs }
}

/** Reads and checks a session file; throws an Error with a message for the user. */
export function parseSession(text: string): SessionFile {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    throw new Error('This is not an OnTheFly session file (it is not valid JSON).')
  }
  const s = data as Partial<SessionFile>
  if (!s || s.format !== SESSION_FORMAT) throw new Error('This is not an OnTheFly session file.')
  if (typeof s.version !== 'number' || s.version > SESSION_VERSION)
    throw new Error('This session was saved by a newer version of OnTheFly. Please update OnTheFly to open it.')
  if (!Array.isArray(s.documents) || !s.settings || !Array.isArray(s.settings.categories))
    throw new Error('The session file is incomplete or damaged.')
  for (const d of s.documents) {
    if (!d || typeof d.name !== 'string') throw new Error('The session file is incomplete or damaged.')
    if (d.annotation && (!Array.isArray(d.annotation.pages) || typeof d.annotation.entities !== 'object'))
      throw new Error(`The annotation of “${d.name}” in the session file is damaged.`)
    if (d.pageTexts && d.annotation && d.pageTexts.length !== d.annotation.pages.length)
      throw new Error(`The annotation of “${d.name}” does not match its pages.`)
  }
  return {
    ...(s as SessionFile),
    selected: Array.isArray(s.selected) ? s.selected.filter((k): k is string => typeof k === 'string') : [],
    proteinInfo: s.proteinInfo && typeof s.proteinInfo === 'object' ? s.proteinInfo : {},
  }
}

/** File name for a session saved now, e.g. onthefly_session_2026-12-03_1015.onthefly.json */
export function sessionFileName(now = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `onthefly_session_${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}_${p(now.getHours())}${p(now.getMinutes())}${SESSION_EXTENSION}`
}
