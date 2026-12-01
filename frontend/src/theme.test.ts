import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { inkOn, paletteFor, similarityFill } from './stats/charts'
import { effectiveTheme, readPref } from './theme'

// Node exposes its own (empty) localStorage global, which hides jsdom's: use an in-memory one.
beforeEach(() => {
  const store = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
    clear: () => store.clear(),
  })
})
afterEach(() => vi.unstubAllGlobals())

describe('theme preference', () => {
  it('defaults to light and reads a saved choice', () => {
    expect(readPref()).toBe('light')
    localStorage.setItem('onthefly-theme', 'dark')
    expect(readPref()).toBe('dark')
    localStorage.setItem('onthefly-theme', 'system')
    expect(readPref()).toBe('system')
    localStorage.setItem('onthefly-theme', 'nonsense')
    expect(readPref()).toBe('light')
  })

  it('resolves "system" with prefers-color-scheme', () => {
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('dark'), addEventListener() {}, removeEventListener() {} }))
    expect(effectiveTheme('system')).toBe('dark')
    expect(effectiveTheme('light')).toBe('light')
  })
})

describe('chart palettes', () => {
  it('reads magnitude as darker in light mode and as brighter in dark mode', () => {
    const light = paletteFor('light').seq
    const dark = paletteFor('dark').seq
    expect(inkOn(light[light.length - 1])).toBe('#ffffff') // darkest fill → white text
    expect(inkOn(dark[dark.length - 1])).toBe('#1c2430') // brightest fill → dark text
    expect(similarityFill(0, 1, paletteFor('dark')).fill).toBe(paletteFor('dark').zero)
  })
})
