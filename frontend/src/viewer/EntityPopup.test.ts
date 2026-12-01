import { describe, expect, it } from 'vitest'
import { selectLabel } from './EntityPopup'

describe('selectLabel', () => {
  it('names each candidate checkbox after the candidate and its identifier', () => {
    expect(selectLabel('TP53', { type: 9606, id: 'ENSP00000269305' })).toBe('Select TP53 (ENSP00000269305)')
    expect(selectLabel('aspirin', { type: -1, id: 'CIDs00002244' })).toBe('Select aspirin (CID 2244)')
  })
})
