// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'
import type { EntityRef, PageAnnotation } from '../types'
import { applyHighlights, refreshMarkStates } from './highlight'
import {
  chooseTabStop,
  firstMarkOf,
  moveIndex,
  moveTabStop,
  navigableMatches,
  navMoveForKey,
  targetOfMark,
  type NavTarget,
} from './roving'
import { buildPageText, type TextContentEntry } from './textmap'

const entities: Record<string, EntityRef[]> = {
  tp53: [{ type: 9606, id: 'ENSP00000269305' }],
  aspirin: [{ type: -1, id: 'CIDs00002244' }],
  mixed: [
    { type: 9606, id: 'ENSP00000269305' },
    { type: -1, id: 'CIDs00002244' },
  ],
  unknown: [{ type: -999, id: 'x' }],
}

const pages: PageAnnotation[] = [
  {
    // Deliberately not sorted by start: navigation follows the text, ids keep the array index.
    matches: [
      { start: 21, end: 28, key: 'aspirin' },
      { start: 0, end: 4, key: 'tp53' },
    ],
  },
  { matches: [] },
  {
    matches: [
      { start: 5, end: 9, key: 'mixed' },
      { start: 14, end: 17, key: 'unknown' },
    ],
  },
]

const all = new Set(['protein', 'chemical'] as const)

describe('navigableMatches', () => {
  it('lists matches in reading order with their mark ids', () => {
    expect(navigableMatches(pages, entities, { first: 0, last: 2 }, all)).toEqual([
      { id: '0:1', page: 0, start: 0 },
      { id: '0:0', page: 0, start: 21 },
      { id: '2:0', page: 2, start: 5 },
      { id: '2:1', page: 2, start: 14 },
    ])
  })

  it('leaves out hidden categories and pages outside the sheet', () => {
    const chemOnly = new Set(['chemical'] as const)
    expect(navigableMatches(pages, entities, { first: 0, last: 2 }, chemOnly).map((t) => t.id)).toEqual([
      '0:0',
      '2:0', // one of its categories is visible
      '2:1', // unknown categories stay visible
    ])
    expect(navigableMatches(pages, entities, { first: 1, last: 2 }, all).map((t) => t.id)).toEqual(['2:0', '2:1'])
    expect(navigableMatches(pages, entities, { first: 0, last: 9 }, new Set()).map((t) => t.id)).toEqual(['2:1'])
  })

  it('is empty before annotation', () => {
    expect(navigableMatches(undefined, undefined, { first: 0, last: 3 }, all)).toEqual([])
  })
})

describe('moveIndex', () => {
  const list: NavTarget[] = [
    { id: '0:1', page: 0, start: 0 },
    { id: '0:0', page: 0, start: 20 },
    { id: '2:0', page: 2, start: 5 },
  ]

  it('steps forward and back without wrapping', () => {
    expect(moveIndex(list, list[0], 'next')).toBe(1)
    expect(moveIndex(list, list[1], 'prev')).toBe(0)
    expect(moveIndex(list, list[2], 'next')).toBe(-1)
    expect(moveIndex(list, list[0], 'prev')).toBe(-1)
  })

  it('jumps to either end and starts at an end without a current match', () => {
    expect(moveIndex(list, list[1], 'first')).toBe(0)
    expect(moveIndex(list, list[1], 'last')).toBe(2)
    expect(moveIndex(list, null, 'next')).toBe(0)
    expect(moveIndex(list, null, 'prev')).toBe(2)
    expect(moveIndex([], null, 'next')).toBe(-1)
  })

  it('uses the position of a current match that is no longer listed', () => {
    const gone = { id: '1:0', page: 1, start: 3 }
    expect(moveIndex(list, gone, 'next')).toBe(2)
    expect(moveIndex(list, gone, 'prev')).toBe(1)
    expect(moveIndex(list, { id: '9:0', page: 9, start: 0 }, 'next')).toBe(-1)
  })
})

describe('navMoveForKey', () => {
  it('maps arrows, n/p and Home/End; ignores modified keys and others', () => {
    expect(navMoveForKey({ key: 'ArrowRight' })).toBe('next')
    expect(navMoveForKey({ key: 'n' })).toBe('next')
    expect(navMoveForKey({ key: 'ArrowLeft' })).toBe('prev')
    expect(navMoveForKey({ key: 'P' })).toBe('prev')
    expect(navMoveForKey({ key: 'Home' })).toBe('first')
    expect(navMoveForKey({ key: 'End' })).toBe('last')
    expect(navMoveForKey({ key: 'n', ctrlKey: true })).toBeNull()
    expect(navMoveForKey({ key: 'ArrowDown' })).toBeNull()
    expect(navMoveForKey({ key: 'Enter' })).toBeNull()
  })
})

// --------------------------------------------------------------------------- DOM helpers

/** Two fake text layers (pages 0 and 2) highlighted like the viewer does. */
function render(): HTMLElement {
  const root = document.createElement('div')
  const pageItems: Record<number, TextContentEntry[]> = {
    0: [
      { str: 'TP53 is inhibited by', hasEOL: true },
      { str: 'aspirin', hasEOL: false },
    ],
    2: [{ str: 'Also TP53 and FOO', hasEOL: false }],
  }
  for (const [page, items] of Object.entries(pageItems)) {
    const layer = document.createElement('div')
    const divs: HTMLElement[] = []
    const strs: string[] = []
    for (const it of items) {
      const str = it.str ?? ''
      const span = document.createElement('span')
      span.textContent = str
      layer.append(span)
      divs.push(span)
      strs.push(str)
    }
    root.append(layer)
    applyHighlights(divs, strs, buildPageText(items), Number(page), pages[Number(page)].matches, entities)
  }
  document.body.append(root)
  return root
}

beforeEach(() => {
  document.body.replaceChildren()
})

describe('tab stop', () => {
  it('starts at the first shown match in reading order', () => {
    const root = render()
    const stop = chooseTabStop(root, null, null)
    expect(stop?.textContent).toBe('TP53')
    expect(stop && targetOfMark(stop)).toEqual({ id: '0:1', page: 0, start: 0 })
  })

  it('prefers the last focused match, then keeps the current stop while it is usable', () => {
    const root = render()
    const aspirin = firstMarkOf(root, '0:0')
    expect(chooseTabStop(root, '0:0', null)).toBe(aspirin)
    const later = firstMarkOf(root, '2:0')
    // Preferred match not rendered (e.g. its page was released): keep the current Tab stop.
    expect(chooseTabStop(root, '7:3', later)).toBe(later)
  })

  it('skips marks hidden by the category filter', () => {
    const root = render()
    refreshMarkStates(root, new Set(['chemical']), new Set(), entities)
    expect(firstMarkOf(root, '0:1')).toBeNull()
    expect(chooseTabStop(root, '0:1', null)?.dataset.match).toBe('0:0')
    refreshMarkStates(root, new Set(), new Set(), entities)
    expect(chooseTabStop(root, null, null)?.dataset.match).toBe('2:1')
  })

  it('keeps exactly one mark in the tab order', () => {
    const root = render()
    const a = chooseTabStop(root, null, null)
    moveTabStop(null, a)
    const b = chooseTabStop(root, '2:0', a)
    moveTabStop(a, b)
    const stops = [...root.querySelectorAll<HTMLElement>('mark')].filter((m) => m.tabIndex === 0)
    expect(stops).toEqual([b])
  })
})
