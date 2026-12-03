import { describe, expect, it } from 'vitest'
import { benjaminiHochberg, fisherUpper } from './network'
import { classifyBetween, describeRelation } from './relations'

describe('significance', () => {
  it('computes the one-sided Fisher exact test (hypergeometric upper tail)', () => {
    // N=10, a=5, b=5: P(X>=5) = 1/C(10,5) = 1/252
    expect(fisherUpper(5, 5, 5, 10)).toBeCloseTo(1 / 252, 10)
    // P(X>=0) = 1 and impossible counts give 0
    expect(fisherUpper(0, 3, 3, 10)).toBe(1)
    expect(fisherUpper(4, 3, 3, 10)).toBe(0)
    // P(X >= 2) with N=100, a=20, b=10 (exact: sum of comb terms) = 0.63695057
    expect(fisherUpper(2, 20, 10, 100)).toBeCloseTo(0.63695057, 7)
  })

  it('adjusts p-values with Benjamini–Hochberg', () => {
    // R: p.adjust(c(0.01, 0.04, 0.03, 0.5), "BH") = 0.04 0.0533 0.0533 0.5
    const q = benjaminiHochberg([0.01, 0.04, 0.03, 0.5])
    expect(q.map((v) => Number(v.toFixed(4)))).toEqual([0.04, 0.0533, 0.0533, 0.5])
  })
})

describe('typed relations', () => {
  it('finds the relation, its direction and negation from the words between two terms', () => {
    expect(classifyBetween(' strongly inhibits ')).toMatchObject({ type: 'inhibition', direction: 'forward', negated: false })
    expect(classifyBetween(' is inhibited by ')).toMatchObject({ type: 'inhibition', direction: 'backward' })
    expect(classifyBetween(' did not activate ')).toMatchObject({ type: 'activation', negated: true })
    expect(classifyBetween(' binds to ')).toMatchObject({ type: 'binding', direction: 'none' })
    expect(classifyBetween(' is associated with ')).toMatchObject({ type: 'association', direction: 'none' })
    expect(classifyBetween(' and ')).toBeNull()
  })

  it('describes relations in words', () => {
    const hit = classifyBetween(' is activated by ')!
    expect(describeRelation(hit, 'MDM2', 'TP53')).toBe('TP53 activates MDM2')
  })
})
