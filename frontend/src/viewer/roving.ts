// Keyboard navigation between highlights (roving tabindex).
//
// The highlights of a document are one Tab stop: exactly one mark (the first piece of one match) has
// tabIndex 0, every other mark has -1. Arrow keys / n / p move between matches. The order comes from
// the annotation (page, then offset), not from the DOM, because pages are rendered lazily: the next
// match may be on a page that has no text layer yet.

import type { CategoryKey, EntityRef, PageAnnotation } from '../types'
import { MARK_SELECTOR, categoriesOf, isShownIn, matchId } from './highlight'
import type { PageRange } from './pages'

/** One match that can receive keyboard focus. `id` is the marks' data-match. */
export interface NavTarget {
  id: string
  page: number
  start: number
}

export type NavMove = 'next' | 'prev' | 'first' | 'last'

/**
 * Matches in reading order (page, then start) on the given pages whose highlight is shown under the
 * category filter (same rule as refreshMarkStates).
 */
export function navigableMatches(
  pages: readonly PageAnnotation[] | undefined,
  entities: Record<string, EntityRef[]> | undefined,
  range: PageRange,
  visible: ReadonlySet<CategoryKey>,
): NavTarget[] {
  if (!pages || !entities) return []
  const shownByKey = new Map<string, boolean>()
  const out: NavTarget[] = []
  const last = Math.min(range.last, pages.length - 1)
  for (let page = Math.max(0, range.first); page <= last; page++) {
    const matches = pages[page]?.matches ?? []
    const order = matches.map((_, i) => i).sort((a, b) => matches[a].start - matches[b].start || a - b)
    for (const i of order) {
      const m = matches[i]
      let shown = shownByKey.get(m.key)
      if (shown === undefined) shownByKey.set(m.key, (shown = isShownIn(categoriesOf(entities[m.key] ?? []), visible)))
      if (shown) out.push({ id: matchId(page, i), page, start: m.start })
    }
  }
  return out
}

function before(a: { page: number; start: number }, b: { page: number; start: number }): boolean {
  return a.page < b.page || (a.page === b.page && a.start < b.start)
}

/**
 * Index into `list` of the match a move leads to, or -1 when there is none (no wrap-around at either
 * end). `current` may be missing from the list (e.g. its category was just hidden); its position
 * then decides what comes next.
 */
export function moveIndex(list: readonly NavTarget[], current: NavTarget | null, move: NavMove): number {
  if (list.length === 0) return -1
  if (move === 'first') return 0
  if (move === 'last') return list.length - 1
  if (!current) return move === 'next' ? 0 : list.length - 1
  const at = list.findIndex((t) => t.id === current.id)
  if (at >= 0) {
    const i = at + (move === 'next' ? 1 : -1)
    return i >= 0 && i < list.length ? i : -1
  }
  if (move === 'next') return list.findIndex((t) => before(current, t))
  for (let i = list.length - 1; i >= 0; i--) if (before(list[i], current)) return i
  return -1
}

/** Move requested by a key press on a highlight, or null for keys the viewer leaves alone. */
export function navMoveForKey(e: {
  key: string
  ctrlKey?: boolean
  metaKey?: boolean
  altKey?: boolean
}): NavMove | null {
  if (e.ctrlKey || e.metaKey || e.altKey) return null
  switch (e.key) {
    case 'ArrowRight':
    case 'n':
    case 'N':
      return 'next'
    case 'ArrowLeft':
    case 'p':
    case 'P':
      return 'prev'
    case 'Home':
      return 'first'
    case 'End':
      return 'last'
    default:
      return null
  }
}

/** Navigation target described by a mark's data attributes. */
export function targetOfMark(mark: HTMLElement): NavTarget {
  return { id: mark.dataset.match ?? '', page: Number(mark.dataset.page), start: Number(mark.dataset.start) }
}

/** The focusable (first) piece of a match, or null when it is not rendered or hidden by the category filter. */
export function firstMarkOf(root: ParentNode, id: string): HTMLElement | null {
  const mark = root.querySelector<HTMLElement>(`${MARK_SELECTOR}[data-match="${id}"][data-first="1"]`)
  return mark && !mark.classList.contains('otf-hidden') ? mark : null
}

/**
 * The mark that should be the Tab stop: the preferred match (the one last focused) when it is rendered
 * and shown, else the current Tab stop while it is still usable, else the first shown match in reading
 * order among the rendered pages. Null when no highlight is rendered.
 */
export function chooseTabStop(root: ParentNode, preferredId: string | null, current: HTMLElement | null): HTMLElement | null {
  if (preferredId) {
    const mark = firstMarkOf(root, preferredId)
    if (mark) return mark
  }
  if (current && current.isConnected && root.contains(current) && !current.classList.contains('otf-hidden')) return current
  let best: HTMLElement | null = null
  let bestPos: NavTarget | null = null
  for (const mark of root.querySelectorAll<HTMLElement>(`${MARK_SELECTOR}[data-first="1"]:not(.otf-hidden)`)) {
    const pos = targetOfMark(mark)
    if (!bestPos || before(pos, bestPos)) {
      best = mark
      bestPos = pos
    }
  }
  return best
}

/** Make `next` the only Tab stop (`previous` is the old one). */
export function moveTabStop(previous: HTMLElement | null, next: HTMLElement | null): void {
  if (previous && previous !== next) previous.tabIndex = -1
  if (next) next.tabIndex = 0
}
