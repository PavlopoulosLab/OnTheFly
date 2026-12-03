// Custom term lists: the user's own words or names (e.g. a lab's gene panel, project-specific terms), matched
// in the page texts after the tagger, case-insensitively and as whole words, in their own category. Matches
// that would overlap a tagger match are left out (the tagger's match wins).
import type { AnnotateResponse, EntityRef } from './types'

/** Type code of custom terms (outside the tagger's range). */
export const CUSTOM_TYPE = -1000
export const MAX_CUSTOM_TERMS = 2000
export const MAX_TERM_CHARS = 100

/** Terms from the text box: one per line; empty lines and lines starting with # are ignored; duplicates (any case) once. */
export function parseTerms(text: string): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const line of text.split(/\r?\n/)) {
    const term = line.trim().replace(/\s+/g, ' ')
    if (!term || term.startsWith('#') || term.length > MAX_TERM_CHARS) continue
    const k = term.toLowerCase()
    if (seen.has(k)) continue
    seen.add(k)
    out.push(term)
    if (out.length >= MAX_CUSTOM_TERMS) break
  }
  return out
}

/** Stable signature of a term list (stored with each annotation, to know when it changed). */
export const termsSignature = (terms: readonly string[]) => terms.map((t) => t.toLowerCase()).join('\n')

function escapeRegExp(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** One regular expression for all terms (longest first), whole words, case-insensitive; spaces match any whitespace. */
export function termsPattern(terms: readonly string[]): RegExp | null {
  if (terms.length === 0) return null
  const alts = [...terms].sort((a, b) => b.length - a.length).map((t) => escapeRegExp(t).replace(/ /g, '\\s+'))
  return new RegExp(`(?<![\\p{L}\\p{N}_])(?:${alts.join('|')})(?![\\p{L}\\p{N}_])`, 'giu')
}

export const customKey = (term: string) => `custom:${term.toLowerCase()}`

/** The annotation with the custom-term matches added (pages' matches stay sorted by start). */
export function addCustomMatches(annotation: AnnotateResponse, pages: readonly string[], terms: readonly string[]): AnnotateResponse {
  const pattern = termsPattern(terms)
  if (!pattern) return annotation
  const canonical = new Map(terms.map((t) => [t.toLowerCase().replace(/\s+/g, ' '), t]))
  const entities: Record<string, EntityRef[]> = { ...annotation.entities }
  const outPages = annotation.pages.map((page, i) => {
    const text = pages[i] ?? ''
    const taken = page.matches.map((m) => [m.start, m.end] as const)
    const added = []
    for (const m of text.matchAll(pattern)) {
      const start = m.index!
      const end = start + m[0].length
      if (taken.some(([s, e]) => start < e && s < end)) continue
      const term = canonical.get(m[0].toLowerCase().replace(/\s+/g, ' ')) ?? m[0]
      const key = customKey(term)
      entities[key] ??= [{ type: CUSTOM_TYPE, id: term }]
      added.push({ start, end, key })
    }
    if (added.length === 0) return page
    return { ...page, matches: [...page.matches, ...added].sort((a, b) => a.start - b.start || a.end - b.end) }
  })
  return { ...annotation, pages: outPages, entities }
}
