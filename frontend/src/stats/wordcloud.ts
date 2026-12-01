// Deterministic word-cloud layout: words sorted by weight are placed along an Archimedean spiral from the
// centre, at the first position where their box overlaps no placed word. Same input → same picture.

export interface CloudWord {
  key: string
  text: string
  weight: number
}

export interface PlacedWord extends CloudWord {
  /** Centre of the word. */
  x: number
  y: number
  /** Font size in px. */
  size: number
  width: number
  height: number
}

export interface CloudOptions {
  width: number
  height: number
  minSize?: number
  maxSize?: number
  /** Width of `text` at font size `size` in px. */
  measure: (text: string, size: number) => number
  /** Gap kept between words, px. */
  padding?: number
}

export interface CloudLayout {
  placed: PlacedWord[]
  /** Words that did not fit (least frequent first to go). */
  dropped: CloudWord[]
}

/** Font size for a weight: square-root scale between minSize and maxSize. */
export function fontSize(weight: number, min: number, max: number, minSize: number, maxSize: number): number {
  if (max <= min) return Math.round((minSize + maxSize) / 2)
  return Math.round(minSize + (maxSize - minSize) * Math.sqrt((weight - min) / (max - min)))
}

export function layoutCloud(words: CloudWord[], opts: CloudOptions): CloudLayout {
  const { width, height, measure } = opts
  const minSize = opts.minSize ?? 12
  const maxSize = opts.maxSize ?? 44
  const pad = opts.padding ?? 3
  const sorted = [...words].sort((a, b) => b.weight - a.weight || a.text.localeCompare(b.text))
  const weights = sorted.map((w) => w.weight)
  const wMax = Math.max(...weights, 0)
  const wMin = Math.min(...weights, wMax)
  const placed: PlacedWord[] = []
  const dropped: CloudWord[] = []
  const cx = width / 2
  const cy = height / 2
  // The spiral is stretched horizontally so the cloud fills a wide box.
  const aspect = width / Math.max(1, height)

  for (const w of sorted) {
    const size = fontSize(w.weight, wMin, wMax, minSize, maxSize)
    const ww = measure(w.text, size) + pad
    const hh = size * 1.2 + pad
    let spot: { x: number; y: number } | null = null
    for (let t = 0; t < 900; t += 0.35) {
      const r = 2.2 * t
      const x = cx + r * Math.cos(t) * aspect * 0.6
      const y = cy + r * Math.sin(t) * 0.6
      if (x - ww / 2 < 0 || x + ww / 2 > width || y - hh / 2 < 0 || y + hh / 2 > height) {
        if (r * 0.6 > Math.max(width, height)) break
        continue
      }
      const hit = placed.some(
        (p) => Math.abs(p.x - x) * 2 < p.width + ww && Math.abs(p.y - y) * 2 < p.height + hh,
      )
      if (!hit) {
        spot = { x, y }
        break
      }
    }
    if (spot) placed.push({ ...w, x: spot.x, y: spot.y, size, width: ww, height: hh })
    else dropped.push(w)
  }
  return { placed, dropped }
}
