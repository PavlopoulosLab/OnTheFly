// DOM highlighting inside a pdf.js text layer.
//
// Each text div (one per pdf.js TextItem, see textmap.ts) initially holds a single text node equal to
// item.str. To highlight, we rebuild the div's children as alternating text nodes and
// <mark class="otf-hl"> elements. A match that spans several divs (e.g. across a line break) becomes
// several marks that share the same data-match id. All text is inserted as text nodes, never as HTML.

import { categoryOf } from '../categories'
import type { CategoryKey, EntityRef, Match, RefKey } from '../types'
import { refKey } from '../types'
import { mapRangeToItems, type PageTextMap } from './textmap'

export const MARK_SELECTOR = 'mark.otf-hl'

/** Distinct known categories of a key's candidates, in candidate order. */
export function categoriesOf(candidates: readonly EntityRef[]): CategoryKey[] {
  const out: CategoryKey[] = []
  for (const c of candidates) {
    const cat = categoryOf(c)?.key
    if (cat && !out.includes(cat)) out.push(cat)
  }
  return out
}

/** '#RRGGBB' → 'rgba(r, g, b, alpha)', optionally darkened (0 = unchanged, 1 = black). */
export function rgba(hex: string, alpha: number, darken = 0): string {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex)
  if (!m) return `rgba(128, 128, 128, ${alpha})`
  const f = 1 - darken
  const [r, g, b] = [m[1], m[2], m[3]].map((h) => Math.round(parseInt(h, 16) * f))
  return `rgba(${r}, ${g}, ${b}, ${alpha})`
}

/** Identifier shared by all marks of one match: "<page>:<index of the match in the page>". */
export function matchId(page: number, index: number): string {
  return `${page}:${index}`
}

/** Restore every modified text div to its original single text node. */
export function clearHighlights(textDivs: readonly HTMLElement[], itemStrs: readonly string[]): void {
  const n = Math.min(textDivs.length, itemStrs.length)
  for (let i = 0; i < n; i++) {
    const div = textDivs[i]
    if (div.childElementCount > 0) div.textContent = itemStrs[i]
  }
}

interface Piece {
  start: number
  end: number
  match: Match
  index: number
  first: boolean
}

/**
 * Wrap the matches of one page in <mark> elements. `textDivs` and `itemStrs` come from the pdf.js
 * TextLayer (textDivs / textContentItemsStr) built from the same textContent as `map`.
 * Returns the number of marks created. Call clearHighlights first when re-applying.
 */
export function applyHighlights(
  textDivs: readonly HTMLElement[],
  itemStrs: readonly string[],
  map: PageTextMap,
  page: number,
  matches: readonly Match[],
  entities: Record<string, EntityRef[]>,
): number {
  // Group the pieces of all matches by text div.
  const byDiv = new Map<number, Piece[]>()
  matches.forEach((match, index) => {
    const ranges = mapRangeToItems(map, match.start, match.end)
    ranges.forEach((r, k) => {
      // pdf.js may stop creating divs on huge pages (MAX_TEXT_DIVS_TO_RENDER); skip what has no div.
      if (r.item >= textDivs.length || r.item >= itemStrs.length) return
      let list = byDiv.get(r.item)
      if (!list) byDiv.set(r.item, (list = []))
      list.push({ start: r.start, end: r.end, match, index, first: k === 0 })
    })
  })

  let created = 0
  for (const [item, pieces] of byDiv) {
    const div = textDivs[item]
    const str = itemStrs[item]
    pieces.sort((a, b) => a.start - b.start || b.end - a.end)
    const nodes: Node[] = []
    let pos = 0
    for (const p of pieces) {
      const start = Math.max(p.start, pos) // never overlap a previous mark
      if (p.end <= start) continue
      if (start > pos) nodes.push(document.createTextNode(str.slice(pos, start)))
      nodes.push(createMark(str.slice(start, p.end), page, p, entities[p.match.key] ?? []))
      created++
      pos = p.end
    }
    if (pos < str.length) nodes.push(document.createTextNode(str.slice(pos)))
    div.replaceChildren(...nodes)
  }
  return created
}

function createMark(text: string, page: number, piece: Piece, candidates: readonly EntityRef[]): HTMLElement {
  const { match, index } = piece
  const mark = document.createElement('mark')
  mark.className = 'otf-hl'
  mark.textContent = text
  mark.dataset.match = matchId(page, index)
  mark.dataset.key = match.key
  mark.dataset.page = String(page)
  mark.dataset.start = String(match.start)
  mark.dataset.end = String(match.end)
  // Keyboard focus goes to the first piece of a match. No mark is a Tab stop by itself: the viewer makes
  // exactly one of them the Tab stop (roving tabindex, see roving.ts).
  mark.dataset.first = piece.first ? '1' : '0'
  mark.tabIndex = -1
  mark.setAttribute('aria-haspopup', 'dialog')

  const cats = categoriesOf(candidates)
  mark.dataset.cats = cats.join(' ')
  const def = candidates.length ? categoryOf(candidates[0]) : undefined
  const color = def?.color ?? '#BBBBBB'
  mark.style.setProperty('--otf-bg', rgba(color, 0.5))
  mark.style.setProperty('--otf-line', rgba(color, 1, 0.45))
  if (candidates.length > 1) mark.classList.add('otf-ambiguous')
  if (cats.length > 1) mark.classList.add('otf-multicat')
  return mark
}

/** A highlight is shown when at least one of its categories is visible; unknown categories stay visible. */
export function isShownIn(cats: readonly CategoryKey[], visible: ReadonlySet<CategoryKey>): boolean {
  return cats.length === 0 || cats.some((c) => visible.has(c))
}

/**
 * Update visibility (category filter) and selection outline of every mark under `root`.
 * Hidden marks lose keyboard focusability; which shown mark is the Tab stop is decided by the viewer.
 */
export function refreshMarkStates(
  root: ParentNode,
  visible: ReadonlySet<CategoryKey>,
  selected: ReadonlySet<RefKey>,
  entities: Record<string, EntityRef[]>,
): void {
  for (const mark of root.querySelectorAll<HTMLElement>(MARK_SELECTOR)) {
    const cats = (mark.dataset.cats ?? '').split(' ').filter(Boolean) as CategoryKey[]
    const shown = isShownIn(cats, visible)
    const candidates = entities[mark.dataset.key ?? ''] ?? []
    const isSelected = candidates.some((c) => selected.has(refKey(c)))
    mark.classList.toggle('otf-hidden', !shown)
    mark.classList.toggle('otf-selected', shown && isSelected)
    if (!shown) mark.tabIndex = -1
    if (!shown) mark.setAttribute('aria-hidden', 'true')
    else mark.removeAttribute('aria-hidden')
  }
}

/** All marks of one match (ids are "<page>:<index>", safe inside a quoted attribute selector). */
export function marksOfMatch(root: ParentNode, id: string): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(`${MARK_SELECTOR}[data-match="${id}"]`)]
}

/** Marks of matches overlapping [start, end) on the given page (exact match preferred). */
export function marksInRange(root: ParentNode, page: number, start: number, end: number): HTMLElement[] {
  const marks = [...root.querySelectorAll<HTMLElement>(`${MARK_SELECTOR}[data-page="${page}"]`)]
  const exact = marks.filter((m) => Number(m.dataset.start) === start && Number(m.dataset.end) === end)
  if (exact.length) return exact
  return marks.filter((m) => Number(m.dataset.start) < end && Number(m.dataset.end) > start)
}
