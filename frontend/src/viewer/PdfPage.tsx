import { memo, useCallback, useEffect, useRef, useState, type CSSProperties } from 'react'
import * as pdfjsLib from 'pdfjs-dist'
import type { PDFDocumentProxy, PDFPageProxy, RenderTask } from 'pdfjs-dist'
import type { TextContent } from 'pdfjs-dist/types/src/display/api'
import type { CategoryKey, EntityRef, Match, RefKey } from '../types'
import { applyHighlights, clearHighlights, refreshMarkStates } from './highlight'
import { buildPageText, type PageTextMap } from './textmap'

/** Upper bound for one canvas (pixels), so high zoom on a HiDPI screen does not exhaust memory. */
const MAX_CANVAS_PIXELS = 16_777_216

export interface PdfPageProps {
  pdf: PDFDocumentProxy
  /** 0-based page index. */
  index: number
  /** Page size at scale 1 (PDF points, rotation applied). */
  width: number
  height: number
  /** CSS pixels per PDF point. */
  scale: number
  /** Render canvas and text layer (page is near the viewport or must be shown). */
  active: boolean
  /** Shared per-page cache of page.getTextContent() (default options). */
  textContentOf: (index: number) => Promise<TextContent>
  matches: readonly Match[] | undefined
  entities: Record<string, EntityRef[]> | undefined
  visibleCategories: ReadonlySet<CategoryKey>
  selected: ReadonlySet<RefKey>
  /** Registers the page element (for scrolling and the IntersectionObserver). */
  pageRef: (index: number, el: HTMLDivElement | null) => void
  /** Called after highlights were (re)applied to this page's text layer, or with null when it is torn down. */
  onLayer: (index: number, layer: HTMLElement | null) => void
  /** Called when the canvas or text layer of this page cannot be rendered (cancellations are not reported). */
  onRenderError: (index: number, err: unknown) => void
}

interface LayerState {
  textLayer: pdfjsLib.TextLayer
  page: PDFPageProxy
  map: PageTextMap
  div: HTMLDivElement
}

/** One PDF page: placeholder sized from the viewport, canvas + pdf.js text layer when active. */
function PdfPage(props: PdfPageProps) {
  const { pdf, index, width, height, scale, active, textContentOf, matches, entities, visibleCategories, selected } =
    props
  const canvasHost = useRef<HTMLDivElement>(null)
  const layerHost = useRef<HTMLDivElement>(null)
  const layerRef = useRef<LayerState | null>(null)
  const scaleRef = useRef(scale)
  scaleRef.current = scale
  const onLayerRef = useRef(props.onLayer)
  onLayerRef.current = props.onLayer
  const onErrorRef = useRef(props.onRenderError)
  onErrorRef.current = props.onRenderError
  const [rendered, setRendered] = useState(false)
  const [renderError, setRenderError] = useState(false)
  // Bumped when a text layer finished rendering, so the highlight effects run for it.
  const [layerVersion, setLayerVersion] = useState(0)

  // Canvas: re-rendered on every scale change. The previous canvas stays (stretched by CSS) until the
  // new one is ready, so zooming does not flash white.
  useEffect(() => {
    const host = canvasHost.current
    if (!host) return
    if (!active) {
      for (const c of host.querySelectorAll('canvas')) {
        // Shrinking the backing store frees the memory immediately in most browsers.
        c.width = 0
        c.height = 0
      }
      host.replaceChildren()
      setRendered(false)
      return
    }
    let cancelled = false
    let task: RenderTask | null = null
    ;(async () => {
      const page = await pdf.getPage(index + 1)
      if (cancelled) return
      const viewport = page.getViewport({ scale })
      let outputScale = window.devicePixelRatio || 1
      const area = viewport.width * viewport.height
      if (area * outputScale * outputScale > MAX_CANVAS_PIXELS) outputScale = Math.sqrt(MAX_CANVAS_PIXELS / area)
      const canvas = document.createElement('canvas')
      canvas.className = 'otf-canvas'
      canvas.width = Math.floor(viewport.width * outputScale)
      canvas.height = Math.floor(viewport.height * outputScale)
      canvas.setAttribute('aria-hidden', 'true')
      const ctx = canvas.getContext('2d', { alpha: false })
      if (!ctx) throw new Error('Canvas 2D context unavailable')
      task = page.render({
        canvasContext: ctx,
        viewport,
        transform: outputScale !== 1 ? [outputScale, 0, 0, outputScale, 0, 0] : undefined,
      })
      await task.promise
      if (cancelled) return
      for (const old of host.querySelectorAll('canvas')) {
        old.width = 0
        old.height = 0
      }
      host.replaceChildren(canvas)
      setRendered(true)
      setRenderError(false)
    })().catch((err: unknown) => {
      if (cancelled || err instanceof pdfjsLib.RenderingCancelledException) return
      console.error(`Rendering page ${index + 1} failed`, err)
      setRenderError(true)
      onErrorRef.current(index, err)
    })
    return () => {
      cancelled = true
      task?.cancel()
    }
  }, [pdf, index, scale, active])

  // Text layer: built once per activation from the cached textContent (the same items the page text
  // was extracted from, so textDivs[i] is TextItem i; see textmap.ts). Zoom only calls update().
  useEffect(() => {
    const host = layerHost.current
    if (!active || !host) return
    let cancelled = false
    let textLayer: pdfjsLib.TextLayer | null = null
    const div = document.createElement('div')
    div.className = 'textLayer'
    host.replaceChildren(div)
    ;(async () => {
      const [page, textContent] = await Promise.all([pdf.getPage(index + 1), textContentOf(index)])
      if (cancelled) return
      const viewport = page.getViewport({ scale: scaleRef.current })
      textLayer = new pdfjsLib.TextLayer({ textContentSource: textContent, container: div, viewport })
      await textLayer.render()
      if (cancelled) return
      // The scale may have changed while rendering.
      if (scaleRef.current !== viewport.scale) textLayer.update({ viewport: page.getViewport({ scale: scaleRef.current }) })
      layerRef.current = { textLayer, page, map: buildPageText(textContent.items), div }
      setLayerVersion((v) => v + 1)
    })().catch((err: unknown) => {
      if (cancelled || err instanceof pdfjsLib.AbortException) return
      console.error(`Text layer of page ${index + 1} failed`, err)
      onErrorRef.current(index, err)
    })
    return () => {
      cancelled = true
      textLayer?.cancel()
      layerRef.current = null
      div.remove()
      onLayerRef.current(index, null)
    }
  }, [pdf, index, active, textContentOf])

  // Zoom: positions follow --scale-factor via CSS; update() re-measures the horizontal text scaling.
  // Marks inside the divs survive this (the divs' textContent is unchanged).
  useEffect(() => {
    const layer = layerRef.current
    if (layer) layer.textLayer.update({ viewport: layer.page.getViewport({ scale }) })
  }, [scale])

  // (Re)apply highlights whenever the text layer or the annotation changes.
  useEffect(() => {
    const layer = layerRef.current
    if (!layer) return
    const { textLayer, map } = layer
    clearHighlights(textLayer.textDivs, textLayer.textContentItemsStr)
    if (matches && entities) applyHighlights(textLayer.textDivs, textLayer.textContentItemsStr, map, index, matches, entities)
  }, [layerVersion, matches, entities, index])

  // Category filter and selection outline; runs after the effect above when both change.
  useEffect(() => {
    const layer = layerRef.current
    if (!layer) return
    refreshMarkStates(layer.div, visibleCategories, selected, entities ?? {})
    onLayerRef.current(index, layer.div)
  }, [layerVersion, matches, entities, visibleCategories, selected, index])

  const { pageRef } = props
  const setPageEl = useCallback((el: HTMLDivElement | null) => pageRef(index, el), [pageRef, index])
  const style = {
    width: `${Math.floor(width * scale)}px`,
    height: `${Math.floor(height * scale)}px`,
    '--scale-factor': String(scale),
  } as CSSProperties

  // No landmark per page: the viewer is a single labelled region, and the page text is read in order.
  return (
    <div className="otf-page" style={style} data-page={index} ref={setPageEl}>
      <div ref={canvasHost} className="otf-canvas-host" />
      <div ref={layerHost} className="otf-layer-host" />
      {!rendered && (
        <div className="otf-page-placeholder" aria-hidden="true">
          {renderError ? `Page ${index + 1} could not be rendered` : `Page ${index + 1}`}
        </div>
      )}
    </div>
  )
}

export default memo(PdfPage)
