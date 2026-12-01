// Pure helpers that tie annotation offsets to pdf.js text items.
//
// How pdf.js 4.10 builds its text layer (TextLayer#processItems / #appendText in build/pdf.mjs):
//   * Every entry of `textContent.items` that has a `str` property (a TextItem) gets exactly one
//     <span> pushed onto `textLayer.textDivs`, in order, and its `str` pushed onto
//     `textLayer.textContentItemsStr`. The span's only child is a text node equal to `item.str`.
//   * Items WITHOUT `str` are marked-content markers (beginMarkedContent / endMarkedContent). They never
//     produce a text div; they only open/close a wrapper <span class="markedContent">. They appear only
//     with getTextContent({ includeMarkedContent: true }); with the default options they are absent,
//     but we skip them anyway so the mapping holds either way.
//   * Items with `str === ''` still get a span in `textDivs` (it is just not attached to the DOM).
//   * `hasEOL` adds a <br> after the span; the line break is not part of any span's text.
//
// The page text sent for annotation is built from the SAME item list:
//     text = concat over TextItems of  item.str + (item.hasEOL ? '\n' : '')
// so TextItem number i (counting only items with `str`) owns the page-text range
// [starts[i], starts[i] + item.str.length) and corresponds to textLayer.textDivs[i]. The '\n' added
// for hasEOL belongs to no div, so match ranges that cross a line end are split around it.
// All offsets are JavaScript (UTF-16) string indices, as in the API.

/** Minimal shape of a pdf.js text content entry (TextItem or TextMarkedContent). */
export interface TextContentEntry {
  str?: string
  hasEOL?: boolean
  /** Set on marked-content markers (e.g. 'beginMarkedContent'). */
  type?: string
}

export interface PageTextMap {
  /** The page text: item.str + (item.hasEOL ? '\n' : '') over all TextItems. */
  text: string
  /** Page-text offset of each TextItem's str (index = text div index). */
  starts: number[]
  /** Length of each TextItem's str. */
  lengths: number[]
}

/** True for entries that produce a text div (pdf.js TextItem); false for marked-content markers. */
export function isTextItem(entry: TextContentEntry): entry is TextContentEntry & { str: string } {
  return typeof entry.str === 'string'
}

/** Build the page text and the per-item start offsets from `textContent.items`. */
export function buildPageText(items: readonly TextContentEntry[]): PageTextMap {
  const parts: string[] = []
  const starts: number[] = []
  const lengths: number[] = []
  let offset = 0
  for (const item of items) {
    if (!isTextItem(item)) continue
    starts.push(offset)
    lengths.push(item.str.length)
    parts.push(item.str)
    offset += item.str.length
    if (item.hasEOL) {
      parts.push('\n')
      offset += 1
    }
  }
  return { text: parts.join(''), starts, lengths }
}

/** Page text only (the string sent to the server). */
export function pageTextOf(items: readonly TextContentEntry[]): string {
  return buildPageText(items).text
}

/** A piece of a match that falls inside one text item: offsets relative to that item's str. */
export interface ItemRange {
  /** Text item / text div index. */
  item: number
  start: number
  end: number
}

/** Index of the last item whose start is <= offset (-1 if none). */
function itemAtOrBefore(starts: readonly number[], offset: number): number {
  let lo = 0
  let hi = starts.length - 1
  let found = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (starts[mid] <= offset) {
      found = mid
      lo = mid + 1
    } else {
      hi = mid - 1
    }
  }
  return found
}

/**
 * Split the page-text range [start, end) into per-item ranges. Characters that belong to no item
 * (the '\n' of hasEOL) are skipped; empty items never receive a range. Out-of-range input is clipped.
 */
export function mapRangeToItems(map: PageTextMap, start: number, end: number): ItemRange[] {
  const out: ItemRange[] = []
  const { starts, lengths } = map
  if (end <= start || starts.length === 0) return out
  // Start from the item containing `start` (or the one just before it, when `start` sits on a '\n').
  let i = Math.max(0, itemAtOrBefore(starts, start))
  for (; i < starts.length && starts[i] < end; i++) {
    const itemStart = starts[i]
    const itemEnd = itemStart + lengths[i]
    const s = Math.max(start, itemStart)
    const e = Math.min(end, itemEnd)
    if (e > s) out.push({ item: i, start: s - itemStart, end: e - itemStart })
  }
  return out
}
