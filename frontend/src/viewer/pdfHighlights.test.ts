import { describe, expect, it } from 'vitest'
import { itemQuad, pageHighlights } from './pdfHighlights'
import { TP53 } from '../tables/testDocs'

const item = (str: string, x: number, y: number, width: number, height = 10, hasEOL = false) => ({
  str,
  transform: [height, 0, 0, height, x, y],
  width,
  height,
  hasEOL,
})

describe('highlights as PDF annotations', () => {
  it('computes the quad of a character range of a horizontal text item', () => {
    const q = itemQuad(item('TP53 and', 100, 700, 80), 0, 4)!
    // x from 100 to 100 + 80*4/8 = 140; top/bottom around the baseline 700
    expect(q[0]).toBeCloseTo(100)
    expect(q[2]).toBeCloseTo(140)
    expect(q[1]).toBeGreaterThan(700)
    expect(q[5]).toBeLessThan(700)
  })

  it('splits a match across text items and keeps only visible types', () => {
    const items = [item('TP', 100, 700, 20), item('53 here', 120, 700, 70, 10, true)]
    const specs = pageHighlights(0, items, [{ start: 0, end: 4, key: 'p' }], { p: [TP53] }, { [TP53.id]: { id: TP53.id, name: 'TP53', annotation: '' } }, null)
    expect(specs).toHaveLength(1)
    expect(specs[0].quads).toHaveLength(2)
    expect(specs[0].title).toBe('Gene / protein')
    expect(specs[0].contents).toContain('TP53 · ENSP00000269305')
    expect(pageHighlights(0, items, [{ start: 0, end: 4, key: 'p' }], { p: [TP53] }, {}, new Set(['chemical']))).toHaveLength(0)
  })
})
