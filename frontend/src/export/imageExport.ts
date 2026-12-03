// Publication-quality image export of the app's SVG charts: SVG (vector), or PNG, JPEG and TIFF rendered at a
// chosen resolution, with the resolution written into the file (PNG pHYs chunk, JPEG JFIF density, TIFF
// X/YResolution) so that layout programs and journals read the intended print size.

export type ImageFormat = 'png' | 'jpeg' | 'tiff' | 'svg'

export const FORMAT_LABEL: Record<ImageFormat, string> = {
  png: 'PNG',
  jpeg: 'JPEG',
  tiff: 'TIFF',
  svg: 'SVG (vector)',
}

export const EXTENSION: Record<ImageFormat, string> = { png: 'png', jpeg: 'jpg', tiff: 'tif', svg: 'svg' }

/** CSS pixels per inch: the size of the chart on screen corresponds to 96 dpi. */
export const SCREEN_DPI = 96
/** Largest raster side browsers draw reliably. */
export const MAX_SIDE = 16000
export const MAX_PIXELS = 160_000_000

const FONT = "system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif"

/** Width and height of an SVG element in CSS pixels. */
export function svgSize(svg: SVGSVGElement): { width: number; height: number } {
  const w = Number(svg.getAttribute('width')) || svg.viewBox?.baseVal?.width || svg.getBoundingClientRect().width
  const h = Number(svg.getAttribute('height')) || svg.viewBox?.baseVal?.height || svg.getBoundingClientRect().height
  return { width: Math.max(1, Math.round(w)), height: Math.max(1, Math.round(h)) }
}

/**
 * One SVG holding every chart (SVG) inside `container`, at their on-screen positions, e.g. a set of small
 * multiples; the single SVG itself when there is only one. Null when there is none.
 */
export function svgOfContainer(container: Element | null): SVGSVGElement | null {
  if (!container) return null
  const svgs = [...container.querySelectorAll('svg')].filter((s) => !s.parentElement?.closest('svg') && s.getBoundingClientRect().width > 20)
  if (svgs.length <= 1) return svgs[0] ?? null
  const box = container.getBoundingClientRect()
  const rects = svgs.map((s) => s.getBoundingClientRect())
  const left = Math.min(...rects.map((r) => r.left))
  const top = Math.min(...rects.map((r) => r.top))
  const width = Math.ceil(Math.max(...rects.map((r) => r.right)) - left)
  const height = Math.ceil(Math.max(...rects.map((r) => r.bottom)) - top)
  void box
  const out = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  out.setAttribute('width', String(width))
  out.setAttribute('height', String(height))
  out.setAttribute('viewBox', `0 0 ${width} ${height}`)
  svgs.forEach((s, i) => {
    const clone = s.cloneNode(true) as SVGSVGElement
    clone.setAttribute('x', String(Math.round(rects[i].left - left)))
    clone.setAttribute('y', String(Math.round(rects[i].top - top)))
    clone.setAttribute('width', String(Math.round(rects[i].width)))
    clone.setAttribute('height', String(Math.round(rects[i].height)))
    out.appendChild(clone)
  })
  return out
}

/** A standalone SVG document of the element: namespaces, explicit size, font, optional background. */
export function serializeSvg(svg: SVGSVGElement, background: string | null): string {
  const { width, height } = svgSize(svg)
  const clone = svg.cloneNode(true) as SVGSVGElement
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
  clone.setAttribute('xmlns:xlink', 'http://www.w3.org/1999/xlink')
  clone.setAttribute('width', String(width))
  clone.setAttribute('height', String(height))
  if (!clone.getAttribute('viewBox')) clone.setAttribute('viewBox', `0 0 ${width} ${height}`)
  clone.setAttribute('font-family', FONT)
  clone.removeAttribute('class')
  clone.removeAttribute('style')
  if (background) {
    const bg = document.createElementNS('http://www.w3.org/2000/svg', 'rect')
    bg.setAttribute('width', '100%')
    bg.setAttribute('height', '100%')
    bg.setAttribute('fill', background)
    clone.insertBefore(bg, clone.firstChild)
  }
  return '<?xml version="1.0" encoding="UTF-8"?>\n' + new XMLSerializer().serializeToString(clone)
}

/** The pixel size of a raster export at `dpi`. */
export function rasterSize(width: number, height: number, dpi: number) {
  const scale = dpi / SCREEN_DPI
  return { width: Math.round(width * scale), height: Math.round(height * scale), scale }
}

/** Draws the SVG on a canvas at `scale`. */
export async function rasterize(svgText: string, width: number, height: number, scale: number, background: string | null): Promise<HTMLCanvasElement> {
  const url = URL.createObjectURL(new Blob([svgText], { type: 'image/svg+xml' }))
  try {
    const img = new Image()
    img.decoding = 'sync'
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve()
      img.onerror = () => reject(new Error('The chart could not be drawn as an image.'))
      img.src = url
    })
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(width * scale)
    canvas.height = Math.round(height * scale)
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('This browser cannot draw images of this size.')
    if (background) {
      ctx.fillStyle = background
      ctx.fillRect(0, 0, canvas.width, canvas.height)
    }
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    return canvas
  } finally {
    URL.revokeObjectURL(url)
  }
}

function canvasBlob(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('The image could not be created (it may be too large).'))), type, quality),
  )
}

// ------------------------------------------------------------------ PNG: pHYs chunk

const CRC_TABLE = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
})()

export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

/** The PNG with a pHYs chunk (pixels per metre) right after IHDR; an existing pHYs is replaced. */
export function setPngDpi(png: Uint8Array, dpi: number): Uint8Array {
  const ppm = Math.round(dpi / 0.0254)
  const chunk = new Uint8Array(21)
  const v = new DataView(chunk.buffer)
  v.setUint32(0, 9)
  chunk.set([0x70, 0x48, 0x59, 0x73], 4) // "pHYs"
  v.setUint32(8, ppm)
  v.setUint32(12, ppm)
  chunk[16] = 1 // unit: metre
  v.setUint32(17, crc32(chunk.subarray(4, 17)))
  // Remove an existing pHYs, then insert after IHDR (8-byte signature + 25-byte IHDR chunk).
  const parts: Uint8Array[] = [png.subarray(0, 33), chunk]
  let at = 33
  const dv = new DataView(png.buffer, png.byteOffset, png.byteLength)
  while (at < png.length) {
    const length = dv.getUint32(at)
    const type = String.fromCharCode(...png.subarray(at + 4, at + 8))
    const end = at + 12 + length
    if (type !== 'pHYs') parts.push(png.subarray(at, end))
    at = end
  }
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let o = 0
  for (const p of parts) {
    out.set(p, o)
    o += p.length
  }
  return out
}

// ------------------------------------------------------------------ JPEG: JFIF density

/** The JPEG with its JFIF density set to `dpi` (an APP0 JFIF segment is added when missing). */
export function setJpegDpi(jpeg: Uint8Array, dpi: number): Uint8Array {
  const d = Math.min(65535, Math.round(dpi))
  // SOI FF D8, then APP0 FF E0 len "JFIF\0" ver(2) units(1) Xdensity(2) Ydensity(2) ...
  if (jpeg[2] === 0xff && jpeg[3] === 0xe0 && String.fromCharCode(...jpeg.subarray(6, 10)) === 'JFIF') {
    const out = jpeg.slice()
    out[13] = 1 // dots per inch
    out[14] = d >> 8
    out[15] = d & 0xff
    out[16] = d >> 8
    out[17] = d & 0xff
    return out
  }
  const app0 = new Uint8Array([0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 1, d >> 8, d & 0xff, d >> 8, d & 0xff, 0, 0])
  const out = new Uint8Array(jpeg.length + app0.length)
  out.set(jpeg.subarray(0, 2), 0)
  out.set(app0, 2)
  out.set(jpeg.subarray(2), 2 + app0.length)
  return out
}

// ------------------------------------------------------------------ TIFF (baseline, uncompressed)

/** A baseline TIFF (little-endian, uncompressed RGB or RGBA, one strip) with the resolution in dots per inch. */
export function encodeTiff(rgba: Uint8ClampedArray | Uint8Array, width: number, height: number, dpi: number, alpha: boolean): Uint8Array {
  const spp = alpha ? 4 : 3
  const pixelBytes = width * height * spp
  const tags: [number, number, number, number | number[]][] = [] // tag, type, count, value(s)
  const SHORT = 3
  const LONG = 4
  const RATIONAL = 5
  const entries = alpha ? 13 : 12
  const ifdOffset = 8
  const ifdSize = 2 + entries * 12 + 4
  let extra = ifdOffset + ifdSize
  const bitsOffset = extra
  extra += spp * 2
  const xresOffset = extra
  extra += 8
  const yresOffset = extra
  extra += 8
  const dataOffset = extra
  tags.push([256, LONG, 1, width])
  tags.push([257, LONG, 1, height])
  tags.push([258, SHORT, spp, bitsOffset])
  tags.push([259, SHORT, 1, 1]) // no compression
  tags.push([262, SHORT, 1, 2]) // RGB
  tags.push([273, LONG, 1, dataOffset])
  tags.push([277, SHORT, 1, spp])
  tags.push([278, LONG, 1, height])
  tags.push([279, LONG, 1, pixelBytes])
  tags.push([282, RATIONAL, 1, xresOffset])
  tags.push([283, RATIONAL, 1, yresOffset])
  tags.push([296, SHORT, 1, 2]) // inches
  if (alpha) tags.push([338, SHORT, 1, 2]) // unassociated alpha
  const out = new Uint8Array(dataOffset + pixelBytes)
  const v = new DataView(out.buffer)
  out.set([0x49, 0x49], 0) // "II"
  v.setUint16(2, 42, true)
  v.setUint32(4, ifdOffset, true)
  v.setUint16(ifdOffset, entries, true)
  tags.sort((a, b) => a[0] - b[0]).forEach(([tag, type, count, value], i) => {
    const at = ifdOffset + 2 + i * 12
    v.setUint16(at, tag, true)
    v.setUint16(at + 2, type, true)
    v.setUint32(at + 4, count, true)
    if (type === SHORT && count === 1) v.setUint16(at + 8, value as number, true)
    else v.setUint32(at + 8, value as number, true)
  })
  v.setUint32(ifdOffset + 2 + entries * 12, 0, true) // no next IFD
  for (let i = 0; i < spp; i++) v.setUint16(bitsOffset + i * 2, 8, true)
  v.setUint32(xresOffset, Math.round(dpi), true)
  v.setUint32(xresOffset + 4, 1, true)
  v.setUint32(yresOffset, Math.round(dpi), true)
  v.setUint32(yresOffset + 4, 1, true)
  let o = dataOffset
  for (let p = 0; p < width * height; p++) {
    out[o++] = rgba[p * 4]
    out[o++] = rgba[p * 4 + 1]
    out[o++] = rgba[p * 4 + 2]
    if (alpha) out[o++] = rgba[p * 4 + 3]
  }
  return out
}

/** The file for a format: SVG text, or a raster at `dpi` with the dpi written into it. */
export async function exportImage(
  svg: SVGSVGElement,
  format: ImageFormat,
  dpi: number,
  background: string | null,
): Promise<{ blob: Blob; width: number; height: number }> {
  const { width, height } = svgSize(svg)
  // JPEG has no transparency.
  const bg = format === 'jpeg' && !background ? '#ffffff' : background
  const text = serializeSvg(svg, bg)
  if (format === 'svg') return { blob: new Blob([text], { type: 'image/svg+xml' }), width, height }
  const size = rasterSize(width, height, dpi)
  if (size.width > MAX_SIDE || size.height > MAX_SIDE || size.width * size.height > MAX_PIXELS) {
    throw new Error(`At ${dpi} dpi the image would be ${size.width} × ${size.height} pixels, more than browsers can draw. Choose a lower resolution.`)
  }
  const canvas = await rasterize(text, width, height, size.scale, bg)
  if (format === 'tiff') {
    const ctx = canvas.getContext('2d')!
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data
    return { blob: new Blob([encodeTiff(data, canvas.width, canvas.height, dpi, !bg)], { type: 'image/tiff' }), ...size }
  }
  if (format === 'jpeg') {
    const bytes = new Uint8Array(await (await canvasBlob(canvas, 'image/jpeg', 0.95)).arrayBuffer())
    return { blob: new Blob([setJpegDpi(bytes, dpi)], { type: 'image/jpeg' }), ...size }
  }
  const bytes = new Uint8Array(await (await canvasBlob(canvas, 'image/png')).arrayBuffer())
  return { blob: new Blob([setPngDpi(bytes, dpi)], { type: 'image/png' }), ...size }
}
