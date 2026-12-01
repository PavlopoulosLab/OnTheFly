import { describe, expect, it } from 'vitest'
import { buildPageText, isTextItem, mapRangeToItems, pageTextOf, type TextContentEntry } from './textmap'

const item = (str: string, hasEOL = false): TextContentEntry => ({ str, hasEOL })

/** Slice the matched characters back out of the items, as the highlighter does. */
function sliceItems(items: TextContentEntry[], ranges: ReturnType<typeof mapRangeToItems>): string[] {
  const textItems = items.filter(isTextItem)
  return ranges.map((r) => textItems[r.item].str.slice(r.start, r.end))
}

describe('buildPageText', () => {
  it('concatenates str and adds a newline for hasEOL', () => {
    const map = buildPageText([item('NMI and'), item(' '), item('IFP35', true), item('serve')])
    expect(map.text).toBe('NMI and IFP35\nserve')
    expect(map.starts).toEqual([0, 7, 8, 14])
    expect(map.lengths).toEqual([7, 1, 5, 5])
  })

  it('keeps empty items (they own a text div) and their EOL', () => {
    const map = buildPageText([item('a'), item('', true), item('b')])
    expect(map.text).toBe('a\nb')
    expect(map.starts).toEqual([0, 1, 2])
    expect(map.lengths).toEqual([1, 0, 1])
  })

  it('skips marked-content entries, which produce no text div', () => {
    const items: TextContentEntry[] = [
      { type: 'beginMarkedContentProps', str: undefined },
      item('TP53'),
      { type: 'endMarkedContent' },
      item(' binds', true),
    ]
    const map = buildPageText(items)
    expect(map.text).toBe('TP53 binds\n')
    expect(map.starts).toEqual([0, 4])
  })

  it('handles an empty page', () => {
    expect(buildPageText([])).toEqual({ text: '', starts: [], lengths: [] })
    expect(pageTextOf([])).toBe('')
  })

  it('uses UTF-16 offsets (astral characters count as 2)', () => {
    const map = buildPageText([item('𝛼-helix '), item('TP53')])
    expect(map.starts[1]).toBe('𝛼-helix '.length)
    expect(map.text.slice(map.starts[1], map.starts[1] + 4)).toBe('TP53')
  })
})

describe('mapRangeToItems', () => {
  const items = [item('NMI and'), item(' '), item('IFP35', true), item('inflammatory', true), item('responses')]
  const map = buildPageText(items)

  it('maps a match inside one item', () => {
    const start = map.text.indexOf('IFP35')
    const ranges = mapRangeToItems(map, start, start + 5)
    expect(ranges).toEqual([{ item: 2, start: 0, end: 5 }])
  })

  it('maps a match at the start of an item and in the middle of one', () => {
    expect(mapRangeToItems(map, 0, 3)).toEqual([{ item: 0, start: 0, end: 3 }])
    expect(mapRangeToItems(map, 4, 7)).toEqual([{ item: 0, start: 4, end: 7 }])
  })

  it('splits a match across items on the same line', () => {
    const ranges = mapRangeToItems(map, 4, 13) // "and IFP35"
    expect(ranges).toEqual([
      { item: 0, start: 4, end: 7 },
      { item: 1, start: 0, end: 1 },
      { item: 2, start: 0, end: 5 },
    ])
    expect(sliceItems(items, ranges).join('')).toBe('and IFP35')
  })

  it('splits a match across a line end and skips the newline', () => {
    const start = map.text.indexOf('inflammatory')
    const end = map.text.indexOf('responses') + 'responses'.length
    expect(map.text.slice(start, end)).toBe('inflammatory\nresponses')
    const ranges = mapRangeToItems(map, start, end)
    expect(sliceItems(items, ranges)).toEqual(['inflammatory', 'responses'])
  })

  it('returns nothing for a range that only covers a newline', () => {
    const nl = map.text.indexOf('\n')
    expect(mapRangeToItems(map, nl, nl + 1)).toEqual([])
  })

  it('handles a range starting on a newline', () => {
    const nl = map.text.indexOf('\n')
    expect(sliceItems(items, mapRangeToItems(map, nl, nl + 4))).toEqual(['inf'])
  })

  it('ignores empty and reversed ranges and clips out-of-range offsets', () => {
    expect(mapRangeToItems(map, 5, 5)).toEqual([])
    expect(mapRangeToItems(map, 6, 2)).toEqual([])
    const last = map.starts.length - 1
    expect(mapRangeToItems(map, map.text.length - 3, map.text.length + 50)).toEqual([
      { item: last, start: 6, end: 9 },
    ])
    expect(mapRangeToItems(map, -5, 3)).toEqual([{ item: 0, start: 0, end: 3 }])
  })

  it('never assigns characters to empty items', () => {
    const its = [item('a'), item('', true), item(''), item('bc')]
    const m = buildPageText(its)
    expect(m.text).toBe('a\nbc')
    expect(mapRangeToItems(m, 0, 4)).toEqual([
      { item: 0, start: 0, end: 1 },
      { item: 3, start: 0, end: 2 },
    ])
  })

  it('round-trips every match of a realistic page', () => {
    const page = [
      item('Damage-associated molecular patterns (DAMP) trigger'),
      item(' '),
      item('innate immune response and', true),
      item('exacerbate inflammation. NMI and IFP35 activate', true),
      item('macrophages through the Toll-like receptor 4 pathway.'),
    ]
    const m = buildPageText(page)
    for (const word of ['innate immune response', 'NMI', 'IFP35', 'macrophages', 'Toll-like receptor 4', 'trigger innate']) {
      const start = m.text.indexOf(word)
      expect(start).toBeGreaterThanOrEqual(0)
      expect(sliceItems(page, mapRangeToItems(m, start, start + word.length)).join('')).toBe(word)
    }
    const across = m.text.indexOf('activate')
    expect(sliceItems(page, mapRangeToItems(m, across, across + 'activate\nmacrophages'.length))).toEqual([
      'activate',
      'macrophages',
    ])
  })
})
