import { describe, expect, it } from 'vitest'
import { computeIntersections, describeIntersection, intersectionName, shortSetName } from './upset'

const sets = [
  { id: 'a', name: 'a.pdf', genes: ['g1', 'g2', 'g3', 'g4'] },
  { id: 'b', name: 'b.pdf', genes: ['g2', 'g3', 'g5'] },
  { id: 'c', name: 'c.xlsx › Up', genes: ['g3', 'g6'] },
]

describe('UpSet intersections', () => {
  it('partitions the genes by exact membership, largest column first', () => {
    const cols = computeIntersections(sets, 'exact')
    expect(cols.map((c) => [c.members.join('+'), c.genes])).toEqual([
      ['a', ['g1', 'g4']],
      ['b', ['g5']],
      ['c', ['g6']],
      ['a+b', ['g2']],
      ['a+b+c', ['g3']],
    ])
    // Every gene is in exactly one column.
    expect(cols.flatMap((c) => c.genes).sort()).toEqual(['g1', 'g2', 'g3', 'g4', 'g5', 'g6'])
  })

  it('counts genes in at least the members of each column', () => {
    const cols = computeIntersections(sets, 'atLeast')
    const byMembers = Object.fromEntries(cols.map((c) => [c.members.join('+'), c.genes]))
    expect(byMembers['a']).toEqual(['g1', 'g2', 'g3', 'g4'])
    expect(byMembers['a+b']).toEqual(['g2', 'g3'])
    expect(byMembers['a+b+c']).toEqual(['g3'])
  })

  it('names and describes columns for Flame lists and tooltips', () => {
    const names = new Map(sets.map((s) => [s.id, s.name]))
    expect(shortSetName('c.xlsx › Up')).toBe('c › Up')
    expect(intersectionName(['a', 'b'], names, 'exact')).toBe('a ∩ b (only)')
    expect(intersectionName(['a'], names, 'exact')).toBe('only a')
    expect(intersectionName(['a', 'c'], names, 'atLeast')).toBe('a ∩ c › Up')
    expect(describeIntersection(['a'], names, 3, 'exact')).toBe('Genes only in a.pdf')
    expect(describeIntersection(['a', 'b'], names, 3, 'exact')).toBe('Genes in a.pdf and b.pdf and in no other document/sheet')
    expect(describeIntersection(['a', 'b', 'c'], names, 3, 'exact')).toBe('Genes in all 3 documents/sheets')
    expect(describeIntersection(['a', 'b'], names, 3, 'atLeast')).toBe('Genes in all of a.pdf and b.pdf')
  })
})
