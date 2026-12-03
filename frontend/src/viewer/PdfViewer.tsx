import {
  useCallback,
  useEffect,
  useId,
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
import { apiPath } from '../api'
import { annotatedPdf } from '../api'
import { serverIdOf } from '../components/docState'
import FullscreenButton from '../components/FullscreenButton'
import { ExportButton } from '../export/ExportDialog'
import { pageSvg } from './pageImage'
import { canvasMeasure, documentHighlights, pageHighlights } from './pdfHighlights'
import { ocrKind, ocrPopupNote } from '../components/OcrNotice'
import type { CategoryKey, DocumentSection, LoadedDocument, ProteinInfo, SelectionProps } from '../types'
import EntityPopup, { type EntityPopupHandle } from './EntityPopup'
import { MARK_SELECTOR, marksInRange, marksOfMatch } from './highlight'
import { clampSection, isFatalPdfError, pagesOf, pageSpan, pdfErrorMessage, sheetLabel, visiblePageRange } from './pages'
import PdfPage from './PdfPage'
import {
  chooseTabStop,
  firstMarkOf,
  moveIndex,
  moveTabStop,
  navigableMatches,
  navMoveForKey,
  targetOfMark,
  type NavMove,
  type NavTarget,
} from './roving'
import { pageTextOf } from './textmap'
import './viewer.css'

pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl

export interface PdfViewerProps extends SelectionProps {
  doc: LoadedDocument
  /** Called once per document id when all page texts are extracted (rule: item.str + (item.hasEOL ? '\n' : '')). */
  onPageTexts: (docId: string, pages: string[]) => void
  proteinInfo: Record<string, ProteinInfo> // keyed by tagger protein id, e.g. ENSP00000269305
  visibleCategories: ReadonlySet<CategoryKey>
  /**
   * Scroll to and briefly flash this mention when it changes (nonce changes on every request). `page` is a
   * 0-based index into pageTexts. A page outside `section` is shown once the App switches to its sheet.
   */
  focus?: { page: number; start: number; end: number; nonce: number }
  /**
   * Worksheet to show: only its pages (firstPage..lastPage) are rendered, with the document's own page
   * numbers. Null shows the whole document. Page texts are always extracted for every page.
   */
  section: DocumentSection | null
  /** pdf.js cannot load or render the document (e.g. deleted on the server, password, invalid PDF). */
  onLoadError: (docId: string, message: string) => void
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
/**
 * A page rendered on request (focus or keyboard navigation) stays forced this long after the request is
 * done, so the IntersectionObserver has reported it as visible before it would otherwise be released.
 */
const FORCED_RELEASE_MS = 1000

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
  const { doc, proteinInfo, visibleCategories, selected, onSelect, focus, section } = props
  const docId = doc.info.id
  const pdfUrl = apiPath(doc.info.pdfUrl)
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
  /** Keyboard navigation waiting for its page's text layer: target, direction, focused element at request time. */
  const pendingNav = useRef<{ target: NavTarget; step: 1 | -1; from: Element | null } | null>(null)
  const releaseTimers = useRef(new Set<number>())
  /** Roving tabindex: the match last focused and the mark that is currently the Tab stop. */
  const currentMatch = useRef<string | null>(null)
  const tabStop = useRef<HTMLElement | null>(null)
  const renderErrorReported = useRef(false)
  const hintId = useId()

  // Latest values for callbacks that must not change identity.
  const latest = useRef({ docId, onPageTexts: props.onPageTexts, onLoadError: props.onLoadError, hasTexts: !!doc.pageTexts })
  latest.current = { docId, onPageTexts: props.onPageTexts, onLoadError: props.onLoadError, hasTexts: !!doc.pageTexts }

  const scale = zoom === 'fit' ? fitScale : zoom

  // ---- annotated PDF and page figures
  const [pdfBusy, setPdfBusy] = useState(false)
  const [pdfError, setPdfError] = useState<string | null>(null)
  /** The page that fills most of the viewer. */
  const currentPageIndex = () => {
    const root = scrollRef.current
    if (!root) return firstShown
    const box = root.getBoundingClientRect()
    let best = firstShown
    let bestArea = -1
    for (const [i, el] of pageEls.current) {
      const r = el.getBoundingClientRect()
      const area = Math.max(0, Math.min(r.bottom, box.bottom) - Math.max(r.top, box.top)) * Math.max(0, Math.min(r.right, box.right) - Math.max(r.left, box.left))
      if (area > bestArea) {
        bestArea = area
        best = i
      }
    }
    return best
  }
  const pageSizeCss = (index: number) => {
    const s = loaded?.sizes[index]
    return s ? { width: Math.round((s.width * 96) / 72), height: Math.round((s.height * 96) / 72) } : undefined
  }
  const pageHighlightsOf = async (index: number) => {
    const ann = doc.annotation
    if (!loaded || !ann || !ann.pages[index]) return []
    const tc = await loaded.textContentOf(index)
    return pageHighlights(
      index,
      tc.items as never[],
      ann.pages[index].matches,
      ann.entities,
      proteinInfo,
      visibleCategories,
      tc.styles as Record<string, { fontFamily?: string }>,
      canvasMeasure(),
    )
  }
  const downloadAnnotated = async () => {
    if (!loaded) return
    setPdfBusy(true)
    setPdfError(null)
    try {
      const specs = await documentHighlights(loaded.pdf, loaded.textContentOf, doc, proteinInfo, visibleCategories)
      const blob = await annotatedPdf(serverIdOf(doc.info.id), specs)
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `${doc.info.name.replace(/\.[^.]+$/, '')}_annotated.pdf`
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 0)
    } catch (e) {
      setPdfError(e instanceof Error ? e.message : 'The annotated PDF could not be created.')
    } finally {
      setPdfBusy(false)
    }
  }
  // Full screen shows the whole main area (tabs, legend and document), as the button on the tabs row does.
  const fullscreenTarget = useCallback(() => scrollRef.current?.closest<HTMLElement>('.viewer-panel') ?? null, [])

  // ---------------------------------------------------------------- loading + text extraction
  useEffect(() => {
    setLoaded(null)
    setLoadError(null)
    setTexts(null)
    setPopup(null)
    setNearViewport(new Set())
    pendingNav.current = null
    currentMatch.current = null
    tabStop.current = null
    renderErrorReported.current = false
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
      const message = pdfErrorMessage(err)
      setLoadError(message)
      latest.current.onLoadError(docId, message)
    })
    return () => {
      cancelled = true
      void task.destroy()
    }
  }, [docId, pdfUrl, canLoad])

  // A page fails to render after the document loaded: report it when the whole document is affected
  // (e.g. the file was deleted on the server while pdf.js was still fetching parts of it).
  const onRenderError = useCallback((_index: number, err: unknown) => {
    if (renderErrorReported.current || !isFatalPdfError(err)) return
    renderErrorReported.current = true
    latest.current.onLoadError(latest.current.docId, pdfErrorMessage(err))
  }, [])

  // ---------------------------------------------------------------- pages shown (sheet)
  const numPages = loaded?.sizes.length ?? 0
  const { first: firstShown, last: lastShown } = visiblePageRange(numPages, section)
  const shownPages = useMemo(() => pagesOf({ first: firstShown, last: lastShown }), [firstShown, lastShown])

  // ---------------------------------------------------------------- fit to width
  const maxPageWidth = useMemo(
    () => Math.max(1, ...(loaded?.sizes.slice(firstShown, lastShown + 1).map((s) => s.width) ?? [1])),
    [loaded, firstShown, lastShown],
  )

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

  // Keep the same relative scroll position when the scale changes; a wheel/pinch zoom keeps the point under the
  // pointer where it is.
  const prevScale = useRef(scale)
  const zoomAnchor = useRef<{ x: number; y: number } | null>(null)
  useLayoutEffect(() => {
    const el = scrollRef.current
    const old = prevScale.current
    prevScale.current = scale
    const anchor = zoomAnchor.current
    zoomAnchor.current = null
    wheelTarget.current = null
    if (!el || old === scale) return
    const ratio = scale / old
    if (anchor) {
      el.scrollTop = (el.scrollTop + anchor.y) * ratio - anchor.y
      el.scrollLeft = (el.scrollLeft + anchor.x) * ratio - anchor.x
    } else {
      el.scrollTop = el.scrollTop * ratio
    }
    popupHandle.current?.reposition()
  }, [scale])

  // Ctrl/⌘ + mouse wheel and trackpad pinch (which browsers report as a wheel event with ctrlKey) zoom the
  // document around the pointer instead of zooming the whole page. Safari reports pinches as gesture events.
  const scaleNow = useRef(scale)
  scaleNow.current = scale
  const wheelTarget = useRef<number | null>(null)
  const wheelFrame = useRef<number>()
  useEffect(() => {
    const el = scrollRef.current
    if (!el || !loaded) return
    const zoomTo = (next: number, clientX: number, clientY: number) => {
      const rect = el.getBoundingClientRect()
      const target = Math.min(MAX_SCALE, Math.max(MIN_SCALE, Math.round(next * 1000) / 1000))
      wheelTarget.current = target
      zoomAnchor.current = { x: clientX - rect.left, y: clientY - rect.top }
      // One re-render per animation frame, however many wheel events arrive.
      if (wheelFrame.current === undefined) {
        wheelFrame.current = requestAnimationFrame(() => {
          wheelFrame.current = undefined
          if (wheelTarget.current !== null) setZoom(wheelTarget.current)
        })
      }
    }
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return
      e.preventDefault()
      const delta = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY
      // One mouse-wheel notch (about 100) zooms by about 1.25, like the + button; pinches send many small steps.
      const factor = Math.exp(-Math.max(-100, Math.min(100, delta)) * 0.0022)
      zoomTo((wheelTarget.current ?? scaleNow.current) * factor, e.clientX, e.clientY)
    }
    let gestureStart = 1
    const onGestureStart = (e: Event) => {
      e.preventDefault()
      gestureStart = scaleNow.current
    }
    const onGestureChange = (e: Event) => {
      e.preventDefault()
      const g = e as Event & { scale: number; clientX: number; clientY: number }
      zoomTo(gestureStart * g.scale, g.clientX, g.clientY)
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    el.addEventListener('gesturestart', onGestureStart)
    el.addEventListener('gesturechange', onGestureChange)
    return () => {
      el.removeEventListener('wheel', onWheel)
      el.removeEventListener('gesturestart', onGestureStart)
      el.removeEventListener('gesturechange', onGestureChange)
      if (wheelFrame.current !== undefined) cancelAnimationFrame(wheelFrame.current)
      wheelFrame.current = undefined
    }
  }, [loaded])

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

  // ---------------------------------------------------------------- forced pages
  const forcePage = (page: number) => setForced((prev) => (prev.has(page) ? prev : new Set(prev).add(page)))

  /** Stop forcing a page shortly after its request is done (it stays rendered while near the viewport). */
  const releaseForced = (page: number) => {
    const timer = window.setTimeout(() => {
      releaseTimers.current.delete(timer)
      if (pendingFocus.current?.page === page || pendingNav.current?.target.page === page) return
      setForced((prev) => {
        if (!prev.has(page)) return prev
        const next = new Set(prev)
        next.delete(page)
        return next
      })
    }, FORCED_RELEASE_MS)
    releaseTimers.current.add(timer)
  }

  useEffect(() => {
    const timers = releaseTimers.current
    return () => {
      for (const t of timers) window.clearTimeout(t)
      timers.clear()
    }
  }, [])

  // ---------------------------------------------------------------- roving tabindex
  /** Make exactly one rendered, shown mark the Tab stop into the highlights. */
  const syncTabStop = useCallback(() => {
    const root = scrollRef.current
    if (!root) return
    const next = chooseTabStop(root, currentMatch.current, tabStop.current)
    moveTabStop(tabStop.current, next)
    tabStop.current = next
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
    releaseForced(f.page)
    if (marks.length) {
      marks[0].scrollIntoView({ block: 'center', inline: 'nearest' })
      flash(marks)
      // Tab now leads to the mention the user asked for.
      currentMatch.current = marks[0].dataset.match ?? null
      syncTabStop()
    }
    // releaseForced only touches refs and state setters.
  }, [syncTabStop])

  // The sheet changed: drop pages that are gone, then either go to a pending focus request (its page
  // may only now exist) or start at the top of the sheet. Declared before the focus effect so that a
  // focus request arriving together with the sheet change wins.
  const prevShown = useRef({ first: firstShown, last: lastShown })
  useEffect(() => {
    const prev = prevShown.current
    if (prev.first === firstShown && prev.last === lastShown) return
    prevShown.current = { first: firstShown, last: lastShown }
    setNearViewport((old) => {
      const next = new Set([...old].filter((i) => i >= firstShown && i <= lastShown))
      return next.size === old.size ? old : next
    })
    if (pendingFocus.current) applyPendingFocus()
    else if (scrollRef.current) scrollRef.current.scrollTop = 0
  }, [firstShown, lastShown, applyPendingFocus])

  useEffect(() => {
    if (!focus) return
    pendingFocus.current = { page: focus.page, start: focus.start, end: focus.end, scrolled: false }
    forcePage(focus.page)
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
      syncTabStop()
      if (layer && pendingFocus.current?.page === index) applyPendingFocus()
      if (layer && pendingNav.current?.target.page === index) keyboard.current.resolvePending(layer)
    },
    [applyPendingFocus, syncTabStop],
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

  // ---------------------------------------------------------------- keyboard navigation
  const annotation = doc.annotation
  const navList = useMemo(
    () =>
      navigableMatches(annotation?.pages, annotation?.entities, { first: firstShown, last: lastShown }, visibleCategories),
    [annotation, firstShown, lastShown, visibleCategories],
  )

  /** Focus a mark; a popup pinned to another match gives way to the hover popup of this one. */
  const focusMark = (mark: HTMLElement) => {
    const cur = popupRef.current
    if (cur?.pinned && cur.matchId !== mark.dataset.match) {
      clearTimers()
      popupRef.current = null
      setPopup(null)
    }
    mark.focus()
  }

  /**
   * Focus a match: directly when its mark is rendered; otherwise render its page first and finish in
   * onLayer. Returns false when the page is rendered but the match has no mark (e.g. it overlaps another
   * match), so the caller moves on to the next one.
   */
  const focusTarget = (target: NavTarget, step: 1 | -1): boolean => {
    const root = scrollRef.current
    if (!root) return true
    const mark = firstMarkOf(root, target.id)
    if (mark) {
      focusMark(mark)
      return true
    }
    if (layers.current.has(target.page) || !pageEls.current.has(target.page)) return false
    pendingNav.current = { target, step, from: document.activeElement }
    forcePage(target.page)
    return true
  }

  const navigate = (current: NavTarget | null, move: NavMove) => {
    const list = navList
    const step = move === 'next' || move === 'first' ? 1 : -1
    pendingNav.current = null
    for (let i = moveIndex(list, current, move); i >= 0 && i < list.length; i += step) {
      if (focusTarget(list[i], step)) return
    }
  }

  // onLayer is stable; it reaches the latest navigation state through this ref.
  const keyboard = useRef({ resolvePending: (_layer: HTMLElement) => {} })
  keyboard.current.resolvePending = (layer: HTMLElement) => {
    const nav = pendingNav.current
    if (!nav) return
    pendingNav.current = null
    releaseForced(nav.target.page)
    // The user moved focus elsewhere meanwhile: do not pull it back.
    const active = document.activeElement
    if (active !== nav.from && active !== document.body && active !== null) return
    const mark = firstMarkOf(layer, nav.target.id)
    if (mark) focusMark(mark)
    else navigate(nav.target, nav.step > 0 ? 'next' : 'prev')
  }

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
      if (!mark) return
      // Roving tabindex: the focused match becomes the Tab stop.
      currentMatch.current = mark.dataset.match ?? null
      syncTabStop()
      if (!popupRef.current?.pinned) openFor(mark, false)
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
      if (!mark) {
        // On the document region itself, n / p jump into the highlights (arrow keys keep scrolling).
        const move = e.target === e.currentTarget && (e.key === 'n' || e.key === 'p') ? navMoveForKey(e) : null
        if (!move) return
        e.preventDefault()
        if (tabStop.current?.isConnected) focusMark(tabStop.current)
        else navigate(null, move === 'next' ? 'first' : 'last')
        return
      }
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault()
        focusPopupNext.current = true
        openFor(mark, true)
        // Same match already open: the effect will not re-run, so focus now.
        if (popupRef.current?.matchId === mark.dataset.match) {
          focusPopupNext.current = false
          popupHandle.current?.focus()
        }
        return
      }
      const move = navMoveForKey(e)
      if (!move) return
      e.preventDefault()
      navigate(targetOfMark(mark), move)
    },
  }

  // ---------------------------------------------------------------- derived data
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
  const shownSection = clampSection(numPages, section)
  const regionLabel = section ? `Document ${doc.info.name}, sheet ${section.name}` : `Document ${doc.info.name}`

  return (
    <div className="otf-viewer">
      <div className="otf-toolbar" role="toolbar" aria-label="Document view">
        <span className="otf-toolbar-name" title={doc.info.name}>
          {doc.info.name}
        </span>
        {shownSection ? (
          <span
            className="otf-toolbar-sheet"
            title={`${shownSection.name}: ${pageSpan(shownSection.firstPage, shownSection.lastPage)} of ${numPages}`}
          >
            {sheetLabel(shownSection)}
          </span>
        ) : (
          numPages > 0 && (
            <span className="otf-toolbar-pages">
              {numPages} {numPages === 1 ? 'page' : 'pages'}
            </span>
          )
        )}
        <span className="otf-toolbar-spacer" />
        <button type="button" onClick={() => zoomBy(1 / ZOOM_STEP)} disabled={!loaded || scale <= MIN_SCALE} aria-label="Zoom out" title="Zoom out (or Ctrl/⌘ + scroll, pinch)">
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
        <button type="button" onClick={() => zoomBy(ZOOM_STEP)} disabled={!loaded || scale >= MAX_SCALE} aria-label="Zoom in" title="Zoom in (or Ctrl/⌘ + scroll, pinch)">
          +
        </button>
        <button
          type="button"
          className="otf-tool-btn"
          onClick={() => void downloadAnnotated()}
          disabled={!loaded || !doc.annotation || pdfBusy}
          title="Download the PDF with the highlights embedded as PDF annotations (opens in any PDF reader; the legend's hidden types are left out)"
        >
          {pdfBusy ? 'Preparing…' : 'Annotated PDF'}
        </button>
        <ExportButton
          className="otf-tool-btn"
          label="Export page…"
          disabled={!loaded}
          size={() => (loaded ? pageSizeCss(currentPageIndex()) : undefined)}
          getSvg={async (dpi) => {
            if (!loaded) return null
            const index = currentPageIndex()
            const highlights = await pageHighlightsOf(index)
            return pageSvg(loaded.pdf, index, highlights, dpi)
          }}
          fileBase={`${doc.info.name.replace(/\.[^.]+$/, '').replace(/[^\w.-]+/g, '_').slice(0, 60)}_page`}
          title="The page on screen with its highlights, as a figure"
        />
        <FullscreenButton target={fullscreenTarget} />
      </div>

      {pdfError && (
        <div className="otf-banner otf-banner-error" role="alert">
          {pdfError}
        </div>
      )}
      {doc.status === 'error' && doc.error && doc.error !== loadError && (
        <div className="otf-banner otf-banner-error" role="alert">
          {doc.error}
        </div>
      )}

      <div
        ref={scrollRef}
        className="otf-scroll"
        role="region"
        aria-label={regionLabel}
        aria-describedby={hintId}
        // Focusable so keyboard users can scroll; the highlights are one further Tab stop inside.
        tabIndex={0}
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
            {shownPages.map((i) => (
              <PdfPage
                key={i}
                pdf={loaded.pdf}
                index={i}
                width={loaded.sizes[i].width}
                height={loaded.sizes[i].height}
                scale={scale}
                active={nearViewport.has(i) || forced.has(i)}
                textContentOf={loaded.textContentOf}
                matches={annotation?.pages[i]?.matches}
                entities={annotation?.entities}
                visibleCategories={visibleCategories}
                selected={selected}
                pageRef={pageRef}
                onLayer={onLayer}
                onRenderError={onRenderError}
              />
            ))}
          </div>
        )}
      </div>
      <p id={hintId} className="otf-sr-only">
        Highlighted terms: Tab moves to them, the arrow keys left and right or N and P move between them, Enter
        opens the details and Escape closes them.
      </p>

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
          ocrNote={ocrPopupNote(ocrKind(doc.info))}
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
