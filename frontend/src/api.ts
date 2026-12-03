import type {
  AnnotateRequest,
  AnnotateResponse,
  AppConfig,
  DocumentInfo,
  ExampleFile,
  FlameRequest,
  FlameResponse,
  Organism,
  ResolveResponse,
} from './types'

/** Error with the server's human-readable message (`{"detail": ...}`). */
export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message)
    this.name = 'ApiError'
  }
}

async function readError(res: Response): Promise<ApiError> {
  let message = `${res.status} ${res.statusText}`
  try {
    const body = await res.json()
    if (body && typeof body.detail === 'string') message = body.detail
    else if (body && Array.isArray(body.detail)) message = body.detail.map((d: { msg?: string }) => d.msg ?? '').join('; ')
  } catch {
    /* not JSON */
  }
  return new ApiError(res.status, message)
}

const BASE = import.meta.env.BASE_URL.endsWith('/') ? import.meta.env.BASE_URL : `${import.meta.env.BASE_URL}/`

/**
 * Prefixes a root-relative path from the server (e.g. a pdfUrl or downloadUrl field) with the app's
 * own base path, so it still resolves correctly when the app is deployed under a subpath (see
 * vite.config.ts). Every call below goes through this via request(); use it directly for a path that
 * bypasses request(), such as PdfViewer's pdfUrl or ExamplesMenu's downloadUrl.
 */
export const apiPath = (path: string) => `${BASE}${path.replace(/^\//, '')}`

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response
  try {
    res = await fetch(apiPath(path), init)
  } catch {
    throw new ApiError(0, 'The OnTheFly server could not be reached. Check your connection and try again.')
  }
  if (!res.ok) throw await readError(res)
  if (res.status === 204) return undefined as T
  return (await res.json()) as T
}

const json = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
})

export const getConfig = () => request<AppConfig>('/api/config')

export const getOrganisms = () => request<Organism[]>('/api/organisms')

/**
 * Uploads a file; the server converts it before answering. `onSent` reports the fraction of the file sent
 * (1 when the upload is complete and the conversion starts), which needs XMLHttpRequest (fetch has no upload
 * progress).
 */
export function uploadDocument(file: File, signal?: AbortSignal, onSent?: (fraction: number) => void): Promise<DocumentInfo> {
  const form = new FormData()
  form.append('file', file, file.name)
  if (!onSent || typeof XMLHttpRequest === 'undefined') {
    return request<DocumentInfo>('/api/documents', { method: 'POST', body: form, signal })
  }
  return new Promise<DocumentInfo>((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', apiPath('/api/documents'))
    xhr.responseType = 'text'
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && e.total > 0) onSent(Math.min(0.999, e.loaded / e.total))
    }
    xhr.upload.onload = () => onSent(1)
    xhr.onload = () => {
      let body: unknown = null
      try {
        body = JSON.parse(xhr.responseText)
      } catch {
        /* not JSON */
      }
      if (xhr.status >= 200 && xhr.status < 300 && body) return resolve(body as DocumentInfo)
      const detail = (body as { detail?: unknown } | null)?.detail
      reject(new ApiError(xhr.status, typeof detail === 'string' ? detail : `${xhr.status} ${xhr.statusText}`))
    }
    xhr.onerror = () => reject(new ApiError(0, 'The OnTheFly server could not be reached. Check your connection and try again.'))
    xhr.onabort = () => reject(new DOMException('The upload was cancelled.', 'AbortError'))
    if (signal) {
      if (signal.aborted) return xhr.abort()
      signal.addEventListener('abort', () => xhr.abort(), { once: true })
    }
    xhr.send(form)
  })
}

export const createTextDocument = (text: string, name?: string) =>
  request<DocumentInfo>('/api/documents/text', json({ text, name }))

export const getExamples = () => request<ExampleFile[]>('/api/examples')

/** An article from Europe PMC by PubMed ID, PMC ID or DOI (full text if open access, else title and abstract). */
export const fetchLiterature = (id: string, signal?: AbortSignal) =>
  request<DocumentInfo>('/api/documents/literature', { ...json({ id }), signal })

/** A Europe PMC record, before it is added (POST /api/literature/search). `id` is what fetchLiterature takes. */
export interface ArticlePreview {
  id: string
  pmid: string | null
  pmcid: string | null
  doi: string | null
  title: string
  authors: string
  journal: string
  year: string
  abstract: string
  /** The full text is available (open access in Europe PMC); otherwise title and abstract only. */
  openAccess: boolean
  source: string
}

/** One result of a PubMed / PubMed Central search. `id` (PMC ID or PMID) is what previewLiterature takes. */
export interface EntrezResult {
  id: string
  pmid: string | null
  pmcid: string | null
  doi: string | null
  title: string
  authors: string
  journal: string
  year: string
}

/** PubMed or PubMed Central search in Entrez syntax, 10 results per page from `start`. */
export const searchEntrez = (db: 'pubmed' | 'pmc', term: string, start = 0) =>
  request<{ db: string; count: number; start: number; translation: string; results: EntrezResult[] }>(
    '/api/literature/search',
    json({ db, term, start }),
  )

/** Title, authors, journal, year and abstract of one article (PubMed ID, PMC ID, DOI or link). */
export const previewLiterature = (id: string) => request<ArticlePreview>('/api/literature/preview', json({ id }))

/** Open a bundled example as a new document (converted on the server, no upload needed). */
export const loadExample = (file: string) =>
  request<DocumentInfo>(`/api/examples/${encodeURIComponent(file)}/load`, { method: 'POST' })

export const deleteDocument = (id: string) =>
  request<void>(`/api/documents/${encodeURIComponent(id)}`, { method: 'DELETE' })

export const annotate = (req: AnnotateRequest, signal?: AbortSignal) =>
  request<AnnotateResponse>('/api/annotate', { ...json(req), signal })

export const resolveProteins = (taxid: number, ids: string[]) =>
  request<ResolveResponse>('/api/resolve', json({ taxid, ids }))

export const sendToFlame = (req: FlameRequest) => request<FlameResponse>('/api/flame', json(req))

/** Stores a co-occurrence network in NORMA or Arena3D (entity types as groups / layers); returns its link. */
export const sendNetwork = (req: {
  tool: 'norma' | 'arena3d'
  name: string
  nodes: { name: string; group: string; color: string; mentions: number }[]
  edges: { source: string; target: string; weight: number; relation?: string }[]
}) => request<{ tool: string; url: string }>('/api/network/send', json(req))

/** The document's PDF with the given highlights written in as PDF annotations. */
export async function annotatedPdf(docId: string, annotations: unknown[]): Promise<Blob> {
  let res: Response
  try {
    res = await fetch(apiPath(`/api/documents/${encodeURIComponent(docId)}/annotated-pdf`), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ annotations }),
    })
  } catch {
    throw new ApiError(0, 'The OnTheFly server could not be reached. Check your connection and try again.')
  }
  if (!res.ok) throw await readError(res)
  return res.blob()
}

export interface KnownSource {
  db: string
  channel: string
  score?: number | null
  evidence?: string | null
  source?: string | null
  url?: string | null
}

/** Which pairs are known: STRING (gene–gene), DISEASES/TISSUES and JensenLab knowledge (others). */
export const checkKnown = (taxid: number, pairs: { a: { type: number; id: string }; b: { type: number; id: string } }[]) =>
  request<{ results: { checked: boolean; known: boolean; sources: KnownSource[] }[]; notes: string[] }>(
    '/api/network/known',
    json({ taxid, pairs }),
  )

export interface GeneMapping {
  entrez: string[]
  uniprot: string[]
  hgnc: string[]
  symbol: string
  description: string
  orthologs: { gene: string; symbol: string }[]
}

/** Entrez, UniProt and HGNC ids (and optionally orthologs in another organism) of genes, from g:Profiler. */
export const mapGenes = (taxid: number, ids: string[], orthologTaxid?: number) =>
  request<{ organism: string; ortholog_organism: string | null; genes: Record<string, GeneMapping> }>(
    '/api/genes/map',
    json({ taxid, ids, ortholog_taxid: orthologTaxid ?? null }),
  )
