// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'
import type { EntityRef, Match } from '../types'
import {
  applyHighlights,
  categoriesOf,
  clearHighlights,
  isShownIn,
  marksInRange,
  marksOfMatch,
  refreshMarkStates,
  rgba,
} from './highlight'
import { buildPageText, type TextContentEntry } from './textmap'

/** Build a fake pdf.js text layer: one span per text item, text = item.str (as TextLayer does). */
function fakeLayer(items: TextContentEntry[]) {
  const layer = document.createElement('div')
  layer.className = 'textLayer'
  const divs: HTMLElement[] = []
  const strs: string[] = []
  for (const it of items) {
    if (typeof it.str !== 'string') continue
    const span = document.createElement('span')
    span.textContent = it.str
    divs.push(span)
    strs.push(it.str)
    if (it.str !== '') layer.append(span)
    if (it.hasEOL) layer.append(document.createElement('br'))
  }
  document.body.append(layer)
  return { layer, divs, strs, map: buildPageText(items) }
}

const entities: Record<string, EntityRef[]> = {
  nmi: [
    { type: 9606, id: 'ENSP00000243346' },
    { type: 9606, id: 'ENSP00000496954' },
  ],
  ifp35: [{ type: 9606, id: 'ENSP00000395590' }],
  infl: [{ type: -21, id: 'GO:0006954' }],
  mixed: [
    { type: 9606, id: 'ENSP00000269305' },
    { type: -1, id: 'CIDs00002244' },
  ],
}

const items: TextContentEntry[] = [
  { str: 'NMI and IFP35 reduce', hasEOL: false },
  { str: ' ', hasEOL: false },
  { str: 'inflammatory', hasEOL: true },
  { str: 'responses in mice', hasEOL: false },
]

function matchesFor(text: string): Match[] {
  const at = (s: string) => text.indexOf(s)
  return [
    { start: at('NMI'), end: at('NMI') + 3, key: 'nmi' },
    { start: at('IFP35'), end: at('IFP35') + 5, key: 'ifp35' },
    { start: at('inflammatory'), end: at('responses') + 9, key: 'infl' },
    { start: at('mice'), end: at('mice') + 4, key: 'mixed' },
  ]
}

beforeEach(() => {
  document.body.replaceChildren()
})

describe('applyHighlights', () => {
  it('wraps matches in marks without changing the text of any div', () => {
    const { layer, divs, strs, map } = fakeLayer(items)
    const n = applyHighlights(divs, strs, map, 0, matchesFor(map.text), entities)
    expect(n).toBe(5) // the cross-line match yields two marks
    divs.forEach((d, i) => expect(d.textContent).toBe(strs[i]))
    const marks = [...layer.querySelectorAll('mark.otf-hl')].map((m) => m.textContent)
    expect(marks).toEqual(['NMI', 'IFP35', 'inflammatory', 'responses', 'mice'])
  })

  it('gives all pieces of one match the same data-match id; no mark is a Tab stop by itself', () => {
    const { layer, divs, strs, map } = fakeLayer(items)
    applyHighlights(divs, strs, map, 2, matchesFor(map.text), entities)
    const pieces = marksOfMatch(layer, '2:2')
    expect(pieces.map((m) => m.textContent)).toEqual(['inflammatory', 'responses'])
    expect(pieces.map((m) => m.dataset.first)).toEqual(['1', '0'])
    // Roving tabindex: the viewer makes one mark the Tab stop (roving.ts).
    expect([...layer.querySelectorAll<HTMLElement>('mark')].every((m) => m.tabIndex === -1)).toBe(true)
    expect(pieces[0].dataset.page).toBe('2')
    expect(pieces[0].dataset.key).toBe('infl')
  })

  it('flags ambiguous and multi-category matches and sets category colours', () => {
    const { layer, divs, strs, map } = fakeLayer(items)
    applyHighlights(divs, strs, map, 0, matchesFor(map.text), entities)
    const [nmi, ifp] = marksOfMatch(layer, '0:0').concat(marksOfMatch(layer, '0:1'))
    expect(nmi.classList.contains('otf-ambiguous')).toBe(true)
    expect(nmi.classList.contains('otf-multicat')).toBe(false)
    expect(ifp.classList.contains('otf-ambiguous')).toBe(false)
    expect(ifp.style.getPropertyValue('--otf-bg')).toBe(rgba('#FB8072', 0.5))
    const mice = marksOfMatch(layer, '0:3')[0]
    expect(mice.classList.contains('otf-multicat')).toBe(true)
    expect(mice.dataset.cats).toBe('protein chemical')
  })

  it('is idempotent after clearHighlights', () => {
    const { layer, divs, strs, map } = fakeLayer(items)
    const matches = matchesFor(map.text)
    applyHighlights(divs, strs, map, 0, matches, entities)
    clearHighlights(divs, strs)
    expect(layer.querySelectorAll('mark').length).toBe(0)
    divs.forEach((d, i) => expect(d.childNodes.length === 0 ? '' : d.firstChild?.nodeValue).toBe(strs[i]))
    applyHighlights(divs, strs, map, 0, matches, entities)
    expect(layer.querySelectorAll('mark').length).toBe(5)
  })

  it('never inserts document text as HTML', () => {
    const evil: TextContentEntry[] = [{ str: '<img src=x onerror=alert(1)> TP53', hasEOL: false }]
    const { layer, divs, strs, map } = fakeLayer(evil)
    const start = map.text.indexOf('TP53')
    applyHighlights(divs, strs, map, 0, [{ start: 0, end: start + 4, key: 'ifp35' }], entities)
    expect(layer.querySelector('img')).toBeNull()
    expect(layer.querySelector('mark')?.textContent).toBe(strs[0])
  })

  it('skips overlapping pieces instead of nesting marks', () => {
    const { layer, divs, strs, map } = fakeLayer([{ str: 'Toll-like receptor 4', hasEOL: false }])
    applyHighlights(
      divs,
      strs,
      map,
      0,
      [
        { start: 0, end: 18, key: 'ifp35' },
        { start: 10, end: 20, key: 'infl' },
      ],
      entities,
    )
    expect([...layer.querySelectorAll('mark')].map((m) => m.textContent)).toEqual(['Toll-like receptor', ' 4'])
    expect(divs[0].textContent).toBe('Toll-like receptor 4')
  })
})

describe('refreshMarkStates', () => {
  it('hides marks of invisible categories and outlines selected candidates', () => {
    const { layer, divs, strs, map } = fakeLayer(items)
    applyHighlights(divs, strs, map, 0, matchesFor(map.text), entities)
    refreshMarkStates(layer, new Set(['protein']), new Set(['9606:ENSP00000395590']), entities)
    const infl = marksOfMatch(layer, '0:2')
    expect(infl.every((m) => m.classList.contains('otf-hidden'))).toBe(true)
    expect(infl[0].tabIndex).toBe(-1)
    expect(infl[0].getAttribute('aria-hidden')).toBe('true')
    expect(marksOfMatch(layer, '0:1')[0].classList.contains('otf-selected')).toBe(true)
    expect(marksOfMatch(layer, '0:0')[0].classList.contains('otf-selected')).toBe(false)
    // Multi-category match stays visible while one of its categories is visible.
    expect(marksOfMatch(layer, '0:3')[0].classList.contains('otf-hidden')).toBe(false)

    refreshMarkStates(layer, new Set(['go_bp']), new Set(), entities)
    expect(infl[0].classList.contains('otf-hidden')).toBe(false)
    expect(infl[0].getAttribute('aria-hidden')).toBeNull()
    expect(marksOfMatch(layer, '0:3')[0].getAttribute('aria-hidden')).toBe('true')
    expect(marksOfMatch(layer, '0:3')[0].classList.contains('otf-hidden')).toBe(true)
  })
})

describe('marksInRange', () => {
  it('prefers the exact match and falls back to overlapping ones', () => {
    const { layer, divs, strs, map } = fakeLayer(items)
    const matches = matchesFor(map.text)
    applyHighlights(divs, strs, map, 4, matches, entities)
    expect(marksInRange(layer, 4, matches[2].start, matches[2].end).map((m) => m.textContent)).toEqual([
      'inflammatory',
      'responses',
    ])
    expect(marksInRange(layer, 4, matches[1].start + 1, matches[1].start + 2).map((m) => m.textContent)).toEqual(['IFP35'])
    expect(marksInRange(layer, 3, matches[1].start, matches[1].end)).toEqual([])
  })
})

describe('helpers', () => {
  it('categoriesOf lists distinct known categories in candidate order', () => {
    expect(categoriesOf(entities.mixed)).toEqual(['protein', 'chemical'])
    expect(categoriesOf(entities.nmi)).toEqual(['protein'])
    expect(categoriesOf([{ type: -999, id: 'x' }])).toEqual([])
  })

  it('isShownIn shows a match when one of its categories is visible, or when it has none', () => {
    expect(isShownIn(['protein', 'chemical'], new Set(['chemical']))).toBe(true)
    expect(isShownIn(['protein'], new Set(['chemical']))).toBe(false)
    expect(isShownIn([], new Set())).toBe(true)
  })

  it('rgba converts and darkens hex colours', () => {
    expect(rgba('#FB8072', 0.5)).toBe('rgba(251, 128, 114, 0.5)')
    expect(rgba('#808080', 1, 0.5)).toBe('rgba(64, 64, 64, 1)')
    expect(rgba('nope', 1)).toBe('rgba(128, 128, 128, 1)')
  })
})
