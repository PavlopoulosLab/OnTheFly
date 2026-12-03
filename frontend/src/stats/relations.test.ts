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

  it('counts the tests left out (p = 1) in the FDR family', () => {
    // R: p.adjust(c(0.01, 0.04, 0.03, 0.5, 1, 1, 1, 1), "BH")[1:4] = 0.08 0.1067 0.1067 1
    const q = benjaminiHochberg([0.01, 0.04, 0.03, 0.5], 8)
    expect(q.map((v) => Number(v.toFixed(4)))).toEqual([0.08, 0.1067, 0.1067, 1])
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

describe('relation direction and scope', () => {
  const dir = (between: string) => {
    const h = classifyBetween(between)
    return h && `${h.type}:${h.direction}`
  }
  it('reads agents named with "by", agent nouns, "target of", "depends on" and active "express"', () => {
    expect(dir(' induced by ')).toBe('activation:backward') // apoptosis induced by TNF
    expect(dir(', a protein regulated by ')).toBe('regulation:backward')
    expect(dir(' inhibitor ')).toBe('inhibition:backward') // the EGFR inhibitor gefitinib
    expect(dir(', an inhibitor of ')).toBe('inhibition:forward')
    expect(dir(' patients treated with ')).toBe('treatment:backward')
    expect(dir(' expression depends on ')).toBe('regulation:backward')
    expect(dir(' is a known target of ')).toBe('regulation:backward')
    expect(dir(' cells express ')).toBe('expression:backward') // HeLa cells express TP53
    expect(dir(' is expressed in ')).toBe('expression:forward')
  })
  it('does not turn a change in a context into a relation', () => {
    expect(classifyBetween(' was increased in ')).toBeNull() // IL6 was increased in sepsis
    expect(classifyBetween(' levels were reduced in ')).toBeNull()
    expect(classifyBetween(' expression is lower in ')).toMatchObject({ type: 'expression' })
    expect(dir(' increased the expression of ')).toBe('activation:forward') // TP53 increased the expression of MDM2
    expect(dir(' promoter and ')).toBeNull()
  })
  it('ignores triggers in another sentence and agents after the second term', () => {
    expect(classifyBetween(' levels were measured. Treatment reduced ')).toBeNull()
    // "TNF is reduced in macrophages by dexamethasone": the "by" does not concern macrophages
    expect(classifyBetween(' is reduced in ', 'macrophages by dexamethasone')).toBeNull()
  })
})
