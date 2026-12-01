import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
} from 'react'
import * as pdfjsLib from 'pdfjs-dist'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import type { TextContent } from 'pdfjs-dist/types/src/display/api'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import type { CategoryKey, LoadedDocument, ProteinInfo, SelectionProps } from '../types'
import EntityPopup, { type EntityPopupHandle } from './EntityPopup'
import { MARK_SELECTOR, marksInRange, marksOfMatch } from './highlight'
import PdfPage from './PdfPage'
import { pageTextOf } from './textmap'
import './viewer.css'

pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl

export interface PdfViewerProps extends SelectionProps {
  doc: LoadedDocument
  /** Called once per document id when all page texts are extracted (rule: item.str + (item.hasEOL ? '\n' : '')). */
  onPageTexts: (docId: string, pages: string[]) => void
  proteinInfo: Record<string, ProteinInfo> // keyed by tagger protein id, e.g. ENSP00000269305
  visibleCategories: ReadonlySet<CategoryKey>
  /** Scroll to and briefly flash this mention when it changes (nonce changes on every request). */
  focus?: { page: number; start: number; end: number; nonce: number }
}

const MIN_SCALE = 0.25
const MAX_SCALE = 5
const ZOOM_STEP = 1.25
/** Horizontal padding of the scroll area (px, both sides together) used for fit-to-width. */
const FIT_PADDING = 32
/** pdf.js scale 1 = 72 dpi; "100 %" in the UI means real size at 96 CSS px per inch. */
const CSS_UNITS = 96 / 72
const HOVER_OPEN_MS = 200
const HOVER_CLOSE_MS = 300
const FLASH_MS = 1600
/** Distance (px) beyond the visible area after which an open popup closes on scroll. */
const SCROLL_CLOSE_PX = 120

/** Documents whose page texts were already reported (onPageTexts is called once per document id). */
const reportedDocs = new Set<string>()

interface Loaded {
  pdf: PDFDocumentProxy
  /** Page sizes at scale 1, rotation applied. */
  sizes: { width: number; height: number }[]
  textContentOf: (index: number) => Promise<TextContent>
}

interface PopupState {
  anchor: HTMLElement
  matchId: string
  key: string
  page: number
  start: number
  end: number
  pinned: boolean
}

function markOf(target: EventTarget | null): HTMLElement | null {
  if (!(target instanceof Element)) return null
  const mark = target.closest<HTMLElement>(MARK_SELECTOR)
  return mark && !mark.classList.contains('otf-hidden') ? mark : null
}

/**
 * Shows a converted document with pdf.js (original layout), highlights the annotated entities in the
 * text layer and opens a popup with database links on hover, focus or click.
 */
export default function PdfViewer(props: PdfViewerProps) {
  const { doc, proteinInfo, visibleCategories, selected, onSelect, focus } = props
  const docId = doc.info.id
  const pdfUrl = doc.info.pdfUrl
  const canLoad = doc.status !== 'uploading' && !!pdfUrl

  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [texts, setTexts] = useState<string[] | null>(null)
  const [zoom, setZoom] = useState<'fit' | number>('fit')
  const [fitScale, setFitScale] = useState(1)
  const [nearViewport, setNearViewport] = useState<ReadonlySet<number>>(new Set())
  const [forced, setForced] = useState<ReadonlySet<number>>(new Set())
  const [popup, setPopup] = useState<PopupState | null>(null)

  const scrollRef = useRef<HTMLDivElement>(null)
  const pageEls = useRef(new Map<number, HTMLDivElement>())
  const layers = useRef(new Map<number, HTMLElement>())
  const observerRef = useRef<IntersectionObserver | null>(null)
  const popupRef = useRef<PopupState | null>(null)
  popupRef.current = popup
  const popupHandle = useRef<EntityPopupHandle>(null)
  const openTimer = useRef<number>()
  const closeTimer = useRef<number>()
  const focusPopupNext = useRef(false)
  const pendingFocus = useRef<{ page: number; start: number; end: number; scrolled: boolean } | null>(null)

  // Latest values for callbacks that must not change identity.
  const latest = useRef({ onPageTexts: props.onPageTexts, hasTexts: !!doc.pageTexts })
  latest.current = { onPageTexts: props.onPageTexts, hasTexts: !!doc.pageTexts }

  const scale = zoom === 'fit' ? fitScale : zoom

  // ---------------------------------------------------------------- loading + text extraction
  useEffect(() => {
    setLoaded(null)
    setLoadError(null)
    setTexts(null)
    setPopup(null)
    setNearViewport(new Set())
    if (!canLoad) return
    let cancelled = false
    const task = pdfjsLib.getDocument({ url: pdfUrl, isEvalSupported: false })
    ;(async () => {
      const pdf = await task.promise
      const pages = await Promise.all(Array.from({ length: pdf.numPages }, (_, i) => pdf.getPage(i + 1)))
      if (cancelled) return
      const sizes = pages.map((p) => {
        const v = p.getViewport({ scale: 1 })
        return { width: v.width, height: v.height }
      })
      // One getTextContent() per page (default options), shared by extraction and the text layers so
      // that both see exactly the same items.
      const cache = new Map<number, Promise<TextContent>>()
      const textContentOf = (i: number) => {
        let p = cache.get(i)
        if (!p) cache.set(i, (p = pages[i].getTextContent()))
        return p
      }
      setLoaded({ pdf, sizes, textContentOf })

      const pageTexts: string[] = []
      for (let i = 0; i < pages.length; i++) {
        const tc = await textContentOf(i)
        if (cancelled) return
        pageTexts.push(pageTextOf(tc.items))
      }
      setTexts(pageTexts)
      if (!reportedDocs.has(docId) && !latest.current.hasTexts) {
        reportedDocs.add(docId)
        latest.current.onPageTexts(docId, pageTexts)
      }
    })().catch((err: unknown) => {
      if (cancelled) return
      console.error('PDF loading failed', err)
      const name = err instanceof Error ? err.name : ''
      setLoadError(
        name === 'InvalidPDFException'
          ? 'The converted document is not a valid PDF.'
          : name === 'MissingPDFException'
            ? 'The document is no longer available on the server. Please upload it again.'
            : name === 'PasswordException'
              ? 'This PDF is password protected and cannot be displayed.'
              : `The document could not be displayed${err instanceof Error && err.message ? `: ${err.message}` : '.'}`,
      )
    })
    return () => {
      cancelled = true
      void task.destroy()
    }
  }, [docId, pdfUrl, canLoad])

  // ---------------------------------------------------------------- fit to width
  const maxPageWidth = useMemo(() => Math.max(1, ...(loaded?.sizes.map((s) => s.width) ?? [1])), [loaded])

  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const update = () => {
      const available = el.clientWidth - FIT_PADDING
      if (available <= 0) return
      const next = Math.min(MAX_SCALE, Math.max(MIN_SCALE, available / maxPageWidth))
      // Ignore sub-pixel jitter so a resize does not trigger needless re-renders.
      setFitScale((old) => (Math.abs(old - next) / old < 0.005 ? old : Math.round(next * 1000) / 1000))
    }
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [maxPageWidth, loaded])

  // Keep the same relative scroll position when the scale changes.
  const prevScale = useRef(scale)
  useLayoutEffect(() => {
    const el = scrollRef.current
    const old = prevScale.current
    prevScale.current = scale
    if (!el || old === scale) return
    el.scrollTop = el.scrollTop * (scale / old)
    popupHandle.current?.reposition()
  }, [scale])

  const zoomBy = (factor: number) =>
    setZoom(Math.min(MAX_SCALE, Math.max(MIN_SCALE, Math.round(scale * factor * 1000) / 1000)))

  // ---------------------------------------------------------------- lazy rendering
  useEffect(() => {
    const root = scrollRef.current
    if (!root || !loaded) return
    const io = new IntersectionObserver(
      (entries) => {
        setNearViewport((prev) => {
          const next = new Set(prev)
          for (const e of entries) {
            const i = Number((e.target as HTMLElement).dataset.page)
            if (e.isIntersecting) next.add(i)
            else next.delete(i)
          }
          return next
        })
      },
      // Render one screen above and below the visible area.
      { root, rootMargin: '100% 0px' },
    )
    observerRef.current = io
    for (const el of pageEls.current.values()) io.observe(el)
    return () => {
      io.disconnect()
      observerRef.current = null
    }
  }, [loaded])

  const pageRef = useCallback((index: number, el: HTMLDivElement | null) => {
    const old = pageEls.current.get(index)
    if (old && old !== el) observerRef.current?.unobserve(old)
    if (el) {
      pageEls.current.set(index, el)
      observerRef.current?.observe(el)
    } else {
      pageEls.current.delete(index)
    }
  }, [])

  // ---------------------------------------------------------------- focus requests
  const flash = (marks: HTMLElement[]) => {
    for (const m of marks) {
      m.classList.remove('otf-flash')
      void m.offsetWidth // restart the animation
      m.classList.add('otf-flash')
      window.setTimeout(() => m.classList.remove('otf-flash'), FLASH_MS)
    }
  }

  const applyPendingFocus = useCallback(() => {
    const f = pendingFocus.current
    const scroller = scrollRef.current
    if (!f || !scroller) return
    const pageEl = pageEls.current.get(f.page)
    if (!pageEl) return
    if (!f.scrolled) {
      f.scrolled = true
      scroller.scrollTop = pageEl.offsetTop - 8
    }
    const layer = layers.current.get(f.page)
    if (!layer) return // the page renders now; we are called again from onLayer
    const marks = marksInRange(layer, f.page, f.start, f.end)
    pendingFocus.current = null
    setForced(new Set())
    if (marks.length) {
      marks[0].scrollIntoView({ block: 'center', inline: 'nearest' })
      flash(marks)
    }
  }, [])

  useEffect(() => {
    if (!focus) return
    pendingFocus.current = { page: focus.page, start: focus.start, end: focus.end, scrolled: false }
    setForced(new Set([focus.page]))
    applyPendingFocus()
    // A new request is signalled by the nonce only.
  }, [focus?.nonce])

  // Pages exist once the PDF is loaded; a request that arrived earlier can now scroll.
  useEffect(() => {
    if (loaded) applyPendingFocus()
  }, [loaded, applyPendingFocus])

  const onLayer = useCallback(
    (index: number, layer: HTMLElement | null) => {
      if (layer) layers.current.set(index, layer)
      else layers.current.delete(index)
      // Highlights were rebuilt (or the page was released): an open popup may point at a removed mark.
      const p = popupRef.current
      if (p && !p.anchor.isConnected) setPopup(null)
      if (layer && pendingFocus.current?.page === index) applyPendingFocus()
    },
    [applyPendingFocus],
  )

  // ---------------------------------------------------------------- popups
  const clearTimers = () => {
    window.clearTimeout(openTimer.current)
    window.clearTimeout(closeTimer.current)
  }

  const openFor = (mark: HTMLElement, pinned: boolean) => {
    clearTimers()
    const id = mark.dataset.match ?? ''
    const cur = popupRef.current
    if (cur && cur.matchId === id && cur.anchor === mark && cur.pinned === pinned) return
    setPopup({
      anchor: mark,
      matchId: id,
      key: mark.dataset.key ?? '',
      page: Number(mark.dataset.page),
      start: Number(mark.dataset.start),
      end: Number(mark.dataset.end),
      pinned,
    })
  }

  const scheduleClose = () => {
    window.clearTimeout(openTimer.current)
    window.clearTimeout(closeTimer.current)
    if (popupRef.current?.pinned) return
    closeTimer.current = window.setTimeout(() => {
      if (!popupRef.current?.pinned) setPopup(null)
    }, HOVER_CLOSE_MS)
  }

  const closePopup = (restoreFocus: boolean) => {
    clearTimers()
    const p = popupRef.current
    setPopup(null)
    if (restoreFocus && p?.anchor.isConnected) p.anchor.focus({ preventScroll: true })
  }

  useEffect(() => clearTimers, [])

  // Mark the marks of the open match as active.
  useEffect(() => {
    if (!popup) return
    const root = scrollRef.current
    const marks = root ? marksOfMatch(root, popup.matchId) : []
    for (const m of marks) m.classList.add('otf-active')
    return () => {
      for (const m of marks) m.classList.remove('otf-active')
    }
  }, [popup])

  // Escape, outside clicks (pinned popups), scrolling and resizing while a popup is open.
  useEffect(() => {
    if (!popup) return
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape') return
      const inPopup = popupHandle.current?.element?.contains(document.activeElement) ?? false
      closePopup(inPopup || document.activeElement === popup.anchor)
    }
    const onPointerDown = (e: PointerEvent) => {
      if (!popupRef.current?.pinned) return
      const t = e.target as Node
      if (popupHandle.current?.element?.contains(t)) return
      if (t instanceof Element && t.closest(MARK_SELECTOR)) return
      closePopup(false)
    }
    const onScroll = () => {
      const p = popupRef.current
      const scroller = scrollRef.current
      if (!p || !scroller) return
      if (!p.anchor.isConnected) return setPopup(null)
      const a = p.anchor.getBoundingClientRect()
      const s = scroller.getBoundingClientRect()
      if (a.bottom < s.top - SCROLL_CLOSE_PX || a.top > s.bottom + SCROLL_CLOSE_PX) setPopup(null)
      else popupHandle.current?.reposition()
    }
    const onResize = () => popupHandle.current?.reposition()
    document.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('scroll', onScroll, true) // capture: also the viewer's own scroll area
    window.addEventListener('resize', onResize)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', onResize)
    }
    // The handlers read the latest state through refs.
  }, [popup])

  // Keyboard: after Enter on a mark, move focus into the popup once it is rendered.
  useEffect(() => {
    if (popup && focusPopupNext.current) {
      focusPopupNext.current = false
      popupHandle.current?.focus()
    }
  }, [popup])

  const handlers = {
    onMouseOver: (e: MouseEvent) => {
      const mark = markOf(e.target)
      if (!mark) return
      window.clearTimeout(closeTimer.current)
      const cur = popupRef.current
      if (cur?.pinned || cur?.matchId === mark.dataset.match) return
      window.clearTimeout(openTimer.current)
      openTimer.current = window.setTimeout(() => openFor(mark, false), HOVER_OPEN_MS)
    },
    onMouseOut: (e: MouseEvent) => {
      const mark = markOf(e.target)
      if (!mark) return
      const to = e.relatedTarget
      if (to instanceof Node && mark.contains(to)) return
      // Moving to another piece of the same match keeps the popup.
      if (markOf(to)?.dataset.match === mark.dataset.match) return
      scheduleClose()
    },
    onClick: (e: MouseEvent) => {
      const mark = markOf(e.target)
      if (!mark) return
      const cur = popupRef.current
      if (cur?.pinned && cur.matchId === mark.dataset.match) closePopup(false)
      else openFor(mark, true)
    },
    onFocus: (e: FocusEvent) => {
      const mark = markOf(e.target)
      if (mark && !popupRef.current?.pinned) openFor(mark, false)
    },
    onBlur: (e: FocusEvent) => {
      if (!markOf(e.target)) return
      const to = e.relatedTarget
      if (to instanceof Node && popupHandle.current?.element?.contains(to)) return
      if (markOf(to)) return // focus moved to another mark: its onFocus takes over
      scheduleClose()
    },
    onKeyDown: (e: KeyboardEvent) => {
      const mark = markOf(e.target)
      if (!mark || (e.key !== 'Enter' && e.key !== ' ')) return
      e.preventDefault()
      focusPopupNext.current = true
      openFor(mark, true)
      // Same match already open: the effect will not re-run, so focus now.
      if (popupRef.current?.matchId === mark.dataset.match) {
        focusPopupNext.current = false
        popupHandle.current?.focus()
      }
    },
  }

  // ---------------------------------------------------------------- derived data
  const annotation = doc.annotation
  const mentionCounts = useMemo(() => {
    const counts = new Map<string, number>()
    for (const p of annotation?.pages ?? []) for (const m of p.matches) counts.set(m.key, (counts.get(m.key) ?? 0) + 1)
    return counts
  }, [annotation])

  const popupText = useMemo(() => {
    if (!popup) return ''
    const t = (texts ?? doc.pageTexts)?.[popup.page]?.slice(popup.start, popup.end)
    if (t) return t.replace(/\s+/g, ' ')
    const root = scrollRef.current
    return root ? marksOfMatch(root, popup.matchId).map((m) => m.textContent ?? '').join(' ') : ''
  }, [popup, texts, doc.pageTexts])

  const scalePct = Math.round((scale / CSS_UNITS) * 100)
  const numPages = loaded?.sizes.length ?? 0

  return (
    <div className="otf-viewer">
      <div className="otf-toolbar" role="toolbar" aria-label="Document view">
        <span className="otf-toolbar-name" title={doc.info.name}>
          {doc.info.name}
        </span>
        {numPages > 0 && (
          <span className="otf-toolbar-pages">
            {numPages} {numPages === 1 ? 'page' : 'pages'}
          </span>
        )}
        <span className="otf-toolbar-spacer" />
        <button type="button" onClick={() => zoomBy(1 / ZOOM_STEP)} disabled={!loaded || scale <= MIN_SCALE} aria-label="Zoom out" title="Zoom out">
          −
        </button>
        <button
          type="button"
          className="otf-zoom-reset"
          onClick={() => setZoom('fit')}
          disabled={!loaded}
          aria-label={`Zoom ${scalePct} %. Reset to fit width`}
          title="Fit to width"
        >
          {zoom === 'fit' ? `Fit (${scalePct} %)` : `${scalePct} %`}
        </button>
        <button type="button" onClick={() => zoomBy(ZOOM_STEP)} disabled={!loaded || scale >= MAX_SCALE} aria-label="Zoom in" title="Zoom in">
          +
        </button>
      </div>

      {doc.status === 'error' && doc.error && (
        <div className="otf-banner otf-banner-error" role="alert">
          {doc.error}
        </div>
      )}

      <div
        ref={scrollRef}
        className="otf-scroll"
        onMouseOver={handlers.onMouseOver}
        onMouseOut={handlers.onMouseOut}
        onClick={handlers.onClick}
        onFocus={handlers.onFocus}
        onBlur={handlers.onBlur}
        onKeyDown={handlers.onKeyDown}
      >
        {loadError ? (
          <div className="otf-status otf-status-error" role="alert">
            {loadError}
          </div>
        ) : !loaded ? (
          canLoad || doc.status === 'uploading' ? (
            <div className="otf-status" role="status">
              <span className="otf-spinner" aria-hidden="true" />
              {doc.status === 'uploading' ? 'Uploading and converting…' : 'Loading document…'}
            </div>
          ) : null
        ) : (
          <div className="otf-pages">
            {loaded.sizes.map((size, i) => (
              <PdfPage
                key={i}
                pdf={loaded.pdf}
                index={i}
                width={size.width}
                height={size.height}
                scale={scale}
                active={nearViewport.has(i) || forced.has(i)}
                textContentOf={loaded.textContentOf}
                matches={annotation?.pages[i]?.matches}
                entities={annotation?.entities}
                visibleCategories={visibleCategories}
                selected={selected}
                pageRef={pageRef}
                onLayer={onLayer}
              />
            ))}
          </div>
        )}
      </div>

      {doc.status === 'annotating' && (
        <div className="otf-annotating" role="status">
          <span className="otf-spinner" aria-hidden="true" />
          Annotating…
        </div>
      )}

      {popup && (
        <EntityPopup
          ref={popupHandle}
          anchor={popup.anchor}
          text={popupText}
          candidates={annotation?.entities[popup.key] ?? []}
          proteinInfo={proteinInfo}
          mentionCount={mentionCounts.get(popup.key) ?? 0}
          pinned={popup.pinned}
          selected={selected}
          onSelect={onSelect}
          onPointerEnter={() => window.clearTimeout(closeTimer.current)}
          onPointerLeave={scheduleClose}
          onClose={() => closePopup(true)}
        />
      )}
    </div>
  )
}
