import { describe, expect, it } from 'vitest'
import { groupEntities } from '../tables/grouping'
import { buildRows } from '../tables/rows'
import { ASPIRIN, CANCER, makeDoc, TP53, PTGS2 } from '../tables/testDocs'
import { circleLayout, coMentionNetwork, concentricLayout, coOccurrence, forceLayout, paragraphSpans, sentenceSpans } from './network'

describe('co-mention network', () => {
  it('splits pages into sentences (and tables into lines)', () => {
    const t = 'TP53 binds MDM2. Aspirin lowers PTGS2!\nNew line. e.g. not split'
    expect(sentenceSpans(t).map(([s, e]) => t.slice(s, e))).toEqual(['TP53 binds MDM2.', 'Aspirin lowers PTGS2!', 'New line. e.g. not split'])
    expect(sentenceSpans('a\tb\nc\td', true).length).toBe(2)
  })

  it('links terms of the same sentence, weighted by sentences, and drops unlinked terms', () => {
    const doc = makeDoc(
      'd',
      ['TP53 and aspirin. TP53 with aspirin again. PTGS2 alone.\n\ncancer'],
      { TP53: 'p', aspirin: 'c', PTGS2: 'x', cancer: 'k' },
      { p: [TP53], c: [ASPIRIN], x: [PTGS2], k: [CANCER] },
    )
    const rows = buildRows(groupEntities([doc], null, null), [doc], {})
    const net = coMentionNetwork(rows, [doc], 10, 1)
    expect(net.edges).toHaveLength(1)
    expect(net.edges[0]).toMatchObject({ weight: 2, dice: 1 })
    expect(net.edges[0].evidence).toHaveLength(2)
    expect(net.nodes.map((r) => r.name).sort()).toEqual(['TP53', 'aspirin'])
    expect(coMentionNetwork(rows, [doc], 10, 3).edges).toEqual([])
  })

  it('lays nodes out inside the box, deterministically', () => {
    const edges = [{ a: 'a', b: 'b', weight: 2 }, { a: 'b', b: 'c', weight: 1 }]
    const p1 = forceLayout(['a', 'b', 'c', 'd'], edges, 400, 300)
    const p2 = forceLayout(['a', 'b', 'c', 'd'], edges, 400, 300)
    expect([...p1.values()]).toEqual([...p2.values()])
    for (const p of p1.values()) {
      expect(p.x).toBeGreaterThanOrEqual(30)
      expect(p.x).toBeLessThanOrEqual(370)
      expect(p.y).toBeGreaterThanOrEqual(30)
      expect(p.y).toBeLessThanOrEqual(270)
    }
  })

  it('links at paragraph and document level, with Dice for the strength', () => {
    const doc = makeDoc(
      'd',
      ['TP53 is here. Aspirin\ntoo.\n\nPTGS2 and cancer.', 'TP53 again'],
      { TP53: 'p', Aspirin: 'c', PTGS2: 'x', cancer: 'k' },
      { p: [TP53], c: [ASPIRIN], x: [PTGS2], k: [CANCER] },
    )
    const rows = buildRows(groupEntities([doc], null, null), [doc], {})
    const name = (net: ReturnType<typeof coOccurrence>) =>
      net.edges.map((e) => [e.a, e.b].map((id) => net.nodes.find((r) => r.group.id === id)!.name).sort().join('+')).sort()
    expect(name(coOccurrence(rows, [doc], 'sentence', 10, 1))).toEqual(['PTGS2+cancer'])
    expect(paragraphSpans('A.\nB\nC').length).toBe(2)
    expect(name(coOccurrence(rows, [doc], 'paragraph', 10, 1))).toEqual(['Aspirin+TP53', 'PTGS2+cancer'])
    const docLevel = coOccurrence(rows, [doc], 'document', 10, 1)
    expect(docLevel.edges).toHaveLength(6) // every pair of the four terms, once (one document)
    expect(docLevel.edges.every((e) => e.dice === 1)).toBe(true)
  })

  it('places nodes on a circle and on concentric rings', () => {
    const c = circleLayout(['a', 'b', 'c', 'd'], 400, 400)
    const r = (p: { x: number; y: number }) => Math.round(Math.hypot(p.x - 200, p.y - 200))
    expect(new Set([...c.values()].map(r)).size).toBe(1)
    const k = concentricLayout(['a', 'b', 'c'], (id) => (id === 'b' ? 5 : 1), 400, 400)
    expect(k.get('b')).toEqual({ x: 200, y: 200 }) // best connected in the middle
  })
})
