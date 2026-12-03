// A document page with its highlights as an SVG figure: the page rendered by pdf.js at the export resolution
// (embedded as an image) with the highlights drawn on top as vector shapes. Exported through the same dialog as
// the charts (PNG, JPEG, TIFF, SVG at a chosen dpi); the figure keeps the page's real size.
import type { PDFDocumentProxy } from 'pdfjs-dist'
import type { HighlightSpec } from './pdfHighlights'

const SVG_NS = 'http://www.w3.org/2000/svg'
/** CSS pixels per PDF point. */
const PX_PER_PT = 96 / 72
/** Largest page raster (pixels); higher resolutions are capped. */
const MAX_PAGE_PIXELS = 120_000_000

/** Size of a page in CSS pixels (its real size at 96 dpi). */
export async function pageSize(pdf: PDFDocumentProxy, index: number) {
  const page = await pdf.getPage(index + 1)
  const vp = page.getViewport({ scale: PX_PER_PT })
  return { width: Math.round(vp.width), height: Math.round(vp.height) }
}

export async function pageSvg(pdf: PDFDocumentProxy, index: number, highlights: HighlightSpec[], dpi: number): Promise<SVGSVGElement> {
  const page = await pdf.getPage(index + 1)
  const base = page.getViewport({ scale: PX_PER_PT })
  let scale = dpi / 72
  const atScale1 = page.getViewport({ scale: 1 })
  if (atScale1.width * atScale1.height * scale * scale > MAX_PAGE_PIXELS) scale = Math.sqrt(MAX_PAGE_PIXELS / (atScale1.width * atScale1.height))
  const vp = page.getViewport({ scale })
  const canvas = document.createElement('canvas')
  canvas.width = Math.ceil(vp.width)
  canvas.height = Math.ceil(vp.height)
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('This browser cannot draw the page at this resolution.')
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  await page.render({ canvasContext: ctx, viewport: vp }).promise
  const dataUrl = canvas.toDataURL('image/png')
  canvas.width = canvas.height = 0 // free the memory

  const svg = document.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('width', String(Math.round(base.width)))
  svg.setAttribute('height', String(Math.round(base.height)))
  svg.setAttribute('viewBox', `0 0 ${base.width} ${base.height}`)
  const img = document.createElementNS(SVG_NS, 'image')
  img.setAttribute('href', dataUrl)
  img.setAttribute('x', '0')
  img.setAttribute('y', '0')
  img.setAttribute('width', String(base.width))
  img.setAttribute('height', String(base.height))
  img.setAttribute('preserveAspectRatio', 'none')
  svg.appendChild(img)
  for (const h of highlights) {
    for (const q of h.quads) {
      // quad: top-left, top-right, bottom-left, bottom-right in PDF user space
      const [tl, tr, bl, br] = [0, 2, 4, 6].map((i) => base.convertToViewportPoint(q[i], q[i + 1]))
      const poly = document.createElementNS(SVG_NS, 'polygon')
      poly.setAttribute('points', [tl, tr, br, bl].map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`).join(' '))
      poly.setAttribute('fill', h.color)
      poly.setAttribute('fill-opacity', '0.4')
      poly.setAttribute('stroke', h.color)
      poly.setAttribute('stroke-width', '0.6')
      svg.appendChild(poly)
    }
  }
  return svg
}
