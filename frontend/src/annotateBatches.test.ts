import { describe, expect, it, vi } from 'vitest'
import { annotateInBatches, mergeAnnotations, pageBatches } from './annotateBatches'
import type { AnnotateRequest, AnnotateResponse } from './types'

describe('annotation batches', () => {
  it('splits pages into consecutive batches below the character limit', () => {
    const pages = ['aaaa', 'bbbb', 'cc', 'dddddddddd', 'e']
    expect(pageBatches(pages, 8)).toEqual([
      { offset: 0, pages: ['aaaa', 'bbbb'] },
      { offset: 2, pages: ['cc'] },
      { offset: 3, pages: ['dddddddddd'] },
      { offset: 4, pages: ['e'] },
    ])
    expect(pageBatches([], 8)).toEqual([])
  })

  it('merges pages, entities and warnings', () => {
    const a: AnnotateResponse = {
      pages: [{ matches: [{ start: 0, end: 5, key: 'k1' }] }],
      entities: { k1: [{ type: 9606, id: 'ENSP1' }] },
      warnings: ['w1'],
    }
    const b: AnnotateResponse = {
      pages: [{ matches: [{ start: 2, end: 7, key: 'k1' }] }, { matches: [] }],
      entities: { k1: [{ type: 9606, id: 'ENSP1' }], k2: [{ type: -1, id: 'CIDm1' }] },
      warnings: ['w2'],
    }
    const merged = mergeAnnotations([a, b])
    expect(merged.pages).toHaveLength(3)
    expect(merged.entities).toEqual({ k1: [{ type: 9606, id: 'ENSP1' }], k2: [{ type: -1, id: 'CIDm1' }] })
    expect(merged.warnings).toEqual(['w1', 'w2'])
  })

  it('sends long documents in several requests with their page offsets', async () => {
    const big = 'x'.repeat(1_000_000)
    const annotate = vi.fn(async (req: AnnotateRequest) => ({
      pages: req.pages.map(() => ({ matches: [] })),
      entities: {},
      warnings: [],
    }))
    const req: AnnotateRequest = { taxid: 9606, categories: ['protein'], pages: [big, big, big] }
    const result = await annotateInBatches(annotate, req)
    expect(annotate).toHaveBeenCalledTimes(2)
    expect(annotate.mock.calls.map((c) => c[0].pageOffset)).toEqual([0, 2])
    expect(result.pages).toHaveLength(3)
  })
})
