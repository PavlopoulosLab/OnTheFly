// Long documents are annotated in several requests (the server accepts at most 3,000,000 characters per
// request, so that one document cannot occupy the shared tagger connections for long). The answers are merged
// into one AnnotateResponse: entity keys come from the tagger and are the same in every request.
import type { AnnotateRequest, AnnotateResponse } from './types'

/** Characters per request; below the server's limit (main.MAX_ANNOTATE_CHARS). */
export const ANNOTATE_MAX_CHARS = 2_500_000

export interface PageBatch {
  /** Index of pages[0] in the whole document. */
  offset: number
  pages: string[]
}

/** Consecutive pages, at most `max` characters per batch (a longer single page is a batch of its own). */
export function pageBatches(pages: string[], max = ANNOTATE_MAX_CHARS): PageBatch[] {
  const batches: PageBatch[] = []
  let current: PageBatch | null = null
  let size = 0
  pages.forEach((page, i) => {
    if (current === null || (size + page.length > max && current.pages.length > 0)) {
      current = { offset: i, pages: [] }
      batches.push(current)
      size = 0
    }
    current.pages.push(page)
    size += page.length
  })
  return batches
}

export function mergeAnnotations(parts: AnnotateResponse[]): AnnotateResponse {
  if (parts.length === 1) return parts[0]
  const entities: AnnotateResponse['entities'] = {}
  for (const part of parts) {
    for (const [key, refs] of Object.entries(part.entities)) {
      const current = (entities[key] ??= [])
      for (const ref of refs) if (!current.some((r) => r.type === ref.type && r.id === ref.id)) current.push(ref)
    }
  }
  return {
    pages: parts.flatMap((p) => p.pages),
    entities,
    warnings: parts.flatMap((p) => p.warnings),
  }
}

/** Annotate all pages, one request per batch (one after the other), and merge the answers. */
export async function annotateInBatches(
  annotate: (req: AnnotateRequest, signal?: AbortSignal) => Promise<AnnotateResponse>,
  req: AnnotateRequest,
  signal?: AbortSignal,
  onProgress?: (done: number, total: number) => void,
): Promise<AnnotateResponse> {
  const batches = pageBatches(req.pages)
  onProgress?.(0, Math.max(1, batches.length))
  if (batches.length <= 1) return annotate(req, signal)
  const parts: AnnotateResponse[] = []
  for (const batch of batches) {
    if (parts.length > 0) onProgress?.(parts.length, batches.length)
    const part = await annotate({ ...req, pages: batch.pages, pageOffset: batch.offset }, signal)
    if (part.pages.length !== batch.pages.length) {
      throw new Error('The annotation service returned an unexpected number of pages.')
    }
    parts.push(part)
  }
  return mergeAnnotations(parts)
}
