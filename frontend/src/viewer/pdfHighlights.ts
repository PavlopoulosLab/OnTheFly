// Highlights as PDF annotations: the position of every match on its page, in PDF user space, from the same
// pdf.js text items the viewer uses (textmap.ts). The server writes them into the PDF as /Highlight
// annotations (backend pdf_annotate.py), so the downloaded file shows them in any PDF reader.
import { categoryOf } from '../categories'
import { linksFor } from '../links'
import type { CategoryKey, EntityRef, LoadedDocument, ProteinInfo } from '../types'
import { buildPageText, isTextItem, type TextContentEntry } from './textmap'

/** A pdf.js TextItem with its geometry. */
interface GeoItem extends TextContentEntry {
  str: string
  transform: number[]
  width: number
  height: number
  fontName?: string
}

/** Width of a text in a font family (any unit), or null when it cannot be measured. */
export type Measure = (text: string, fontFamily: string) => number | null

/**
 * A canvas-based measure: the same approach as pdf.js's text layer, which lays each item out in the item's
 * font family and stretches it to the item's width, so highlights line up with the rendered words.
 */
export function canvasMeasure(): Measure {
  let ctx: CanvasRenderingContext2D | null = null
  try {
    ctx = document.createElement('canvas').getContext('2d')
  } catch {
    ctx = null
  }
  return (text, fontFamily) => {
    if (!ctx) return null
    ctx.font = `100px ${fontFamily || 'sans-serif'}`
    const w = ctx.measureText(text).width
    return Number.isFinite(w) ? w : null
  }
}

export interface HighlightSpec {
  page: number
  /** QuadPoints: per box x1 y1 x2 y2 x3 y3 x4 y4 (top-left, top-right, bottom-left, bottom-right). */
  quads: number[][]
  color: string
  title: string
  contents: string
}

/** Quad of characters [from, to) of a text item (proportional within the item, which is exact for most fonts). */
export function itemQuad(item: GeoItem, from: number, to: number, measure?: Measure, fontFamily = ''): number[] | null {
  const len = item.str.length
  if (len === 0 || to <= from) return null
  // Fraction of the item's width before `from` and before `to`: measured in the item's font when possible.
  let f0 = from / len
  let f1 = to / len
  if (measure) {
    const total = measure(item.str, fontFamily)
    if (total && total > 0) {
      const a0 = measure(item.str.slice(0, from), fontFamily)
      const a1 = measure(item.str.slice(0, to), fontFamily)
      if (a0 !== null && a1 !== null) {
        f0 = a0 / total
        f1 = a1 / total
      }
    }
  }
  const [a, b, c, d, e, f] = item.transform
  const sx = Math.hypot(a, b) || 1
  const sy = Math.hypot(c, d) || 1
  const dir = { x: a / sx, y: b / sx }
  const up = { x: c / sy, y: d / sy }
  const h = item.height || sy
  const t0 = f0 * item.width
  const t1 = f1 * item.width
  const top = 0.88 * h
  const bottom = -0.24 * h
  const pt = (t: number, v: number) => [e + dir.x * t + up.x * v, f + dir.y * t + up.y * v]
  return [...pt(t0, top), ...pt(t1, top), ...pt(t0, bottom), ...pt(t1, bottom)]
}

/** The highlight specs of one page from its pdf.js text items and the page's matches. */
export function pageHighlights(
  page: number,
  items: readonly TextContentEntry[],
  matches: readonly { start: number; end: number; key: string }[],
  entities: Record<string, EntityRef[]>,
  proteinInfo: Record<string, ProteinInfo>,
  visible: ReadonlySet<CategoryKey> | null,
  styles: Record<string, { fontFamily?: string }> = {},
  measure?: Measure,
): HighlightSpec[] {
  const textItems = items.filter(isTextItem) as GeoItem[]
  const map = buildPageText(items)
  const out: HighlightSpec[] = []
  for (const m of matches) {
    const refs = entities[m.key] ?? []
    const cat = refs.length ? categoryOf(refs[0]) : undefined
    if (!cat || (visible && !refs.some((r) => visible.has(categoryOf(r)?.key as CategoryKey)))) continue
    const quads: number[][] = []
    for (let i = 0; i < textItems.length; i++) {
      const s = map.starts[i]
      const len = map.lengths[i]
      if (s + len <= m.start || s >= m.end) continue
      const it = textItems[i]
      const family = (it.fontName && styles[it.fontName]?.fontFamily) || 'sans-serif'
      const q = itemQuad(it, Math.max(m.start, s) - s, Math.min(m.end, s + len) - s, measure, family)
      if (q) quads.push(q.map((v) => Math.round(v * 100) / 100))
    }
    if (quads.length === 0) continue
    const surface = map.text.slice(m.start, m.end).replace(/\s+/g, ' ')
    const described = refs
      .map((r) => {
        const name = r.type > 0 ? proteinInfo[r.id]?.name : undefined
        const link = linksFor(r, proteinInfo[r.id])[0]
        return [name, r.id, link?.url].filter(Boolean).join(' · ')
      })
      .join('\n')
    const ambiguous = refs.length > 1 ? ` (ambiguous: ${refs.length} candidates)` : ''
    out.push({
      page,
      quads,
      color: refs.length > 1 ? '#bbbbbb' : cat.color,
      title: `${cat.label}${ambiguous}`,
      contents: `${surface}\n${described}`,
    })
  }
  return out
}

interface PdfLike {
  numPages: number
}

/** Highlight specs of a whole document; `textContentOf(i)` gives page i's pdf.js text content. */
export async function documentHighlights(
  pdf: PdfLike,
  textContentOf: (index: number) => Promise<{ items: unknown[]; styles?: unknown }>,
  doc: LoadedDocument,
  proteinInfo: Record<string, ProteinInfo>,
  visible: ReadonlySet<CategoryKey> | null,
): Promise<HighlightSpec[]> {
  const ann = doc.annotation
  if (!ann) return []
  const specs: HighlightSpec[] = []
  const measure = canvasMeasure()
  for (let i = 0; i < Math.min(pdf.numPages, ann.pages.length); i++) {
    const matches = ann.pages[i].matches
    if (matches.length === 0) continue
    const tc = await textContentOf(i)
    specs.push(
      ...pageHighlights(i, tc.items as TextContentEntry[], matches, ann.entities, proteinInfo, visible, (tc.styles ?? {}) as Record<string, { fontFamily?: string }>, measure),
    )
  }
  return specs
}
