import { describe, expect, it } from 'vitest'
import { BUNDLE_STRONG, bundleEdges, compatibility, smoothPath } from './bundling'

describe('force-directed edge bundling', () => {
  it('rates parallel nearby edges as compatible and perpendicular ones as not', () => {
    const a = { p: { x: 0, y: 0 }, q: { x: 100, y: 0 } }
    expect(compatibility(a, { p: { x: 0, y: 10 }, q: { x: 100, y: 10 } })).toBeGreaterThan(0.8)
    expect(compatibility(a, { p: { x: 50, y: -50 }, q: { x: 50, y: 50 } })).toBe(0)
  })

  it('keeps the end points and pulls parallel edges together', () => {
    const segs = [
      { p: { x: 0, y: 0 }, q: { x: 200, y: 0 } },
      { p: { x: 0, y: 30 }, q: { x: 200, y: 30 } },
    ]
    const [l1, l2] = bundleEdges(segs)
    expect(l1[0]).toEqual({ x: 0, y: 0 })
    expect(l1[l1.length - 1]).toEqual({ x: 200, y: 0 })
    const mid = (l: { x: number; y: number }[]) => l[Math.floor(l.length / 2)]
    expect(mid(l2).y - mid(l1).y).toBeLessThan(25) // closer than the original 30
  })

  it('bundles a few hundred edges quickly', () => {
    const segs = Array.from({ length: 400 }, (_, i) => ({
      p: { x: (i * 37) % 600, y: (i * 53) % 400 },
      q: { x: (i * 91 + 300) % 600, y: (i * 17 + 200) % 400 },
    }))
    const t0 = performance.now()
    const lines = bundleEdges(segs, BUNDLE_STRONG)
    expect(lines).toHaveLength(400)
    expect(performance.now() - t0).toBeLessThan(3000)
    expect(smoothPath(lines[0]).startsWith('M')).toBe(true)
  })
})
