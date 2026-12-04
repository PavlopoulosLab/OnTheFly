import { describe, expect, it } from 'vitest'
import { displayVersion } from './version'

describe('displayVersion', () => {
  it('leaves out a patch number of 0', () => {
    expect(displayVersion('3.0.0')).toBe('3.0')
    expect(displayVersion('3.1.0')).toBe('3.1')
    expect(displayVersion('3.0.2')).toBe('3.0.2')
    expect(displayVersion(undefined)).toBe('')
  })
})
