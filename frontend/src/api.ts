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

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response
  try {
    res = await fetch(path, init)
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

export function uploadDocument(file: File, signal?: AbortSignal): Promise<DocumentInfo> {
  const form = new FormData()
  form.append('file', file, file.name)
  return request<DocumentInfo>('/api/documents', { method: 'POST', body: form, signal })
}

export const createTextDocument = (text: string, name?: string) =>
  request<DocumentInfo>('/api/documents/text', json({ text, name }))

export const getExamples = () => request<ExampleFile[]>('/api/examples')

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
