// Application shell. App owns all state: server config, organisms and examples, loaded documents and
// their active sheets, annotation settings, selection, protein names, legend visibility, entity-panel
// scope and focus requests.
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { annotateInBatches, pageBatches } from './annotateBatches'
import { addCustomMatches, parseTerms, termsSignature } from './customTerms'
import * as api from './api'
import type { ArticlePreview } from './api'
import { DEFAULT_CATEGORIES, DEFAULT_TAXID, taggerCategories } from './categories'
import AnnotationOptions from './components/AnnotationOptions'
import DocumentList, { type PendingUpload } from './components/DocumentList'
import DocumentTabs, { panelId, tabId } from './components/DocumentTabs'
import EntityPanel from './components/EntityPanel'
import { checkExamples, parseExampleParam, stripExampleParam } from './components/examples'
import { checkFileContents, errorMessage, validateFiles, type RejectedFile } from './components/files'
import { fmtDuration } from './components/Progress'
import Footer from './components/Footer'
import FullscreenButton, { fullscreenElement } from './components/FullscreenButton'
import Header, { DEFAULT_FLAME_URL } from './components/Header'
import Legend from './components/Legend'
import SessionControls from './components/SessionControls'
import { buildReportHtml, reportFileName } from './report'
import { base64ToBytes, buildSession, parseSession, sessionFileName } from './session'
import { OcrBanner } from './components/OcrNotice'
import SidebarResizer, { useSidebarLayout } from './components/SidebarResizer'
import SheetTabs from './components/SheetTabs'
import {
  activeSectionOf,
  pruneActiveSections,
  sectionIndexForFocus,
  type ActiveSections,
  type EntityScope,
} from './components/sheets'
import ViewTabs, { VIEW_PANEL_ID, VIEW_TAB_ID, type MainView } from './components/ViewTabs'
import AddDocuments from './components/AddDocuments'
import ConfirmDialog, { type ConfirmRequest } from './components/ConfirmDialog'
import {
  countsByCategory,
  emptyAnnotation,
  hasText,
  needsAnnotation,
  organismName,
  organismOf,
  presentRefKeys,
  proteinIdsByTaxid,
  pruneSelection,
  serverIdOf,
  toggleKeys,
  type AnnotationSettings,
} from './components/docState'
import OrganismDialog, { type OrganismRequest } from './components/OrganismDialog'
import { useHashRoute } from './components/route'
import { ThemeContext, useThemeState } from './theme'
import About from './pages/About'
import FlameLists from './pages/FlameLists'
import Help from './pages/Help'
import Home from './pages/Home'
import { sectionsOf } from './sections'
import { groupEntities, type Mention } from './tables/grouping'
import type {
  AnnotateResponse,
  AnnotationRun,
  AppConfig,
  CategoryKey,
  DocumentInfo,
  ExampleFile,
  LoadedDocument,
  Organism,
  ProteinInfo,
  RefKey,
} from './types'
import RunParameters from './params/RunParameters'
import { documentViewParams, runReport } from './params/runParams'
import NetworkView from './stats/NetworkView'
import Statistics from './stats/Statistics'
import PdfViewer from './viewer/PdfViewer'

/** Uploads converted in parallel (conversion with LibreOffice or OCR is heavy on the server). */
const UPLOAD_CONCURRENCY = 3
/** Protein ids per /api/resolve request. */
const RESOLVE_CHUNK = 500
/** Below this width the three panels are stacked (keep in sync with styles.css). */
const STACKED_QUERY = '(max-width: 999px)'

interface FocusRequest {
  docId: string
  target: { page: number; start: number; end: number; nonce: number }
}

/** A file to upload, or a bundled example to open (both end up as a new document). */
type QueuedUpload = {
  localId: string
  /** Show the document as soon as it is ready (first file of a batch). */
  makeActive: boolean
  /** Organism chosen for the document when it was added. */
  organism: number
} & (
  | { file: File; example?: undefined; article?: undefined }
  | { example: string; file?: undefined; article?: undefined }
  | { article: string; file?: undefined; example?: undefined }
)

export default function App() {
  const route = useHashRoute()
  const { pref: themePref, theme, setPref: setThemePref } = useThemeState()

  // --- server configuration ------------------------------------------------
  const [config, setConfig] = useState<AppConfig | null>(null)
  const [configError, setConfigError] = useState<string | null>(null)
  const [organisms, setOrganisms] = useState<Organism[]>([])
  const [organismsError, setOrganismsError] = useState<string | null>(null)

  const loadConfig = useCallback(() => {
    setConfigError(null)
    api.getConfig().then(setConfig, (e) => setConfigError(errorMessage(e)))
    api.getOrganisms().then(
      (list) => {
        setOrganisms(list)
        setOrganismsError(null)
      },
      (e) => setOrganismsError(errorMessage(e)),
    )
  }, [])
  useEffect(() => loadConfig(), [loadConfig])

  // Bundled examples (Examples menu, Help page, #/annotate?example=… links).
  const [examples, setExamples] = useState<ExampleFile[] | null>(null)
  const [examplesError, setExamplesError] = useState<string | null>(null)
  const loadExamples = useCallback(() => {
    setExamplesError(null)
    api.getExamples().then(
      (list) => setExamples(list),
      (e) => setExamplesError(errorMessage(e)),
    )
  }, [])
  useEffect(() => loadExamples(), [loadExamples])

  // --- documents, settings, selection ---------------------------------------
  const [docs, setDocs] = useState<LoadedDocument[]>([])
  const [uploads, setUploads] = useState<PendingUpload[]>([])
  const [activeDocId, setActiveDocId] = useState<string | null>(null)
  /** The "Add documents" view is open while documents are loaded. */
  const [addOpen, setAddOpen] = useState(false)
  /** Sheet shown per spreadsheet (index into info.sections; null or absent = all sheets). */
  const [activeSections, setActiveSections] = useState<ActiveSections>({})
  /** Bumped to mount a document's viewer again after its PDF could not be loaded. */
  const [viewerGenerations, setViewerGenerations] = useState<Record<string, number>>({})
  const [selected, setSelected] = useState<Set<RefKey>>(() => new Set())
  const [proteinInfo, setProteinInfo] = useState<Record<string, ProteinInfo>>({})
  const [taxid, setTaxid] = useState(DEFAULT_TAXID)
  const [categories, setCategories] = useState<CategoryKey[]>(DEFAULT_CATEGORIES)
  const [visibleCategories, setVisibleCategories] = useState<ReadonlySet<CategoryKey>>(() => new Set(DEFAULT_CATEGORIES))
  const [scope, setScope] = useState<EntityScope>('document')
  // "Which organism?" dialogs waiting for an answer (shown one at a time).
  const [organismRequests, setOrganismRequests] = useState<(OrganismRequest & { resolve: (c: Record<string, number> | null) => void })[]>([])
  // The document viewer and the entity table are parallel tabs of the main area.
  const [mainView, setMainView] = useState<MainView>('document')
  const [focus, setFocus] = useState<FocusRequest | null>(null)

  // Latest values for asynchronous callbacks (uploads, annotation) without re-creating them.
  // The user's own terms (one per line), remembered in this browser.
  const [customTermsText, setCustomTermsText] = useState(() => {
    try {
      return localStorage.getItem('otf.customTerms') ?? ''
    } catch {
      return ''
    }
  })
  const customTerms = useMemo(() => parseTerms(customTermsText), [customTermsText])
  const customSignature = termsSignature(customTerms)
  useEffect(() => {
    try {
      localStorage.setItem('otf.customTerms', customTermsText)
    } catch {
      /* storage unavailable: the list is simply not remembered */
    }
  }, [customTermsText])
  const customTermsRef = useRef(customTerms)
  customTermsRef.current = customTerms
  const settingsRef = useRef<AnnotationSettings>({ taxid, categories, customTerms: customSignature })
  const docsRef = useRef(docs)
  const uploadsRef = useRef(uploads)
  useEffect(() => {
    settingsRef.current = { taxid, categories, customTerms: customSignature }
  }, [taxid, categories])
  useEffect(() => {
    docsRef.current = docs
  }, [docs])
  useEffect(() => {
    uploadsRef.current = uploads
  }, [uploads])

  const annotationControllers = useRef(new Map<string, AbortController>())
  const uploadControllers = useRef(new Map<string, AbortController>())
  const uploadQueue = useRef<QueuedUpload[]>([])
  const configRef = useRef(config)
  configRef.current = config
  const runningUploads = useRef(0)
  const requestedProteins = useRef(new Set<string>())
  const sequence = useRef(0)
  const viewerPanelRef = useRef<HTMLElement>(null)
  const workspaceRef = useRef<HTMLDivElement>(null)
  const sidebarRef = useRef<HTMLElement>(null)
  const sidebarLayout = useSidebarLayout()
  /** Documents whose PDF could not be loaded or rendered by the viewer. */
  const viewerFailed = useRef(new Set<string>())

  const updateDoc = useCallback((docId: string, patch: Partial<LoadedDocument>) => {
    setDocs((prev) => prev.map((d) => (d.info.id === docId ? { ...d, ...patch } : d)))
  }, [])

  /** Fetch names/descriptions of proteins not seen before (best effort: failures are ignored and retried later). */
  const resolveNewProteins = useCallback((annotation: AnnotateResponse) => {
    const requested = requestedProteins.current
    for (const [tx, ids] of proteinIdsByTaxid([annotation])) {
      const fresh = ids.filter((id) => !requested.has(`${tx}:${id}`))
      fresh.forEach((id) => requested.add(`${tx}:${id}`))
      for (let i = 0; i < fresh.length; i += RESOLVE_CHUNK) {
        const chunk = fresh.slice(i, i + RESOLVE_CHUNK)
        api.resolveProteins(tx, chunk).then(
          (res) => setProteinInfo((prev) => ({ ...prev, ...res.proteins })),
          () => chunk.forEach((id) => requested.delete(`${tx}:${id}`)),
        )
      }
    }
  }, [])

  /**
   * Annotates one document with its own organism and the current categories; a newer request for the same document
   * cancels the older one.
   */
  const runAnnotation = useCallback(
    async (docId: string, pages: string[]) => {
      const current = settingsRef.current
      if (current.categories.length === 0) return
      const doc = docsRef.current.find((d) => d.info.id === docId)
      const settings = { taxid: doc ? organismOf(doc, current) : current.taxid, categories: current.categories }
      annotationControllers.current.get(docId)?.abort()
      const useCustom = settings.categories.includes('custom')
      const terms = useCustom ? customTermsRef.current : []
      const done = {
        taxid: settings.taxid,
        categories: settings.categories,
        customTerms: useCustom ? termsSignature(terms) : undefined,
        error: undefined,
      }
      const tagged = taggerCategories(settings.categories)

      if (!hasText(pages)) {
        annotationControllers.current.delete(docId)
        const run: AnnotationRun = { at: new Date().toISOString(), ms: 0, requests: 0, pages: pages.length, characters: 0 }
        updateDoc(docId, { ...done, status: 'annotated', annotation: emptyAnnotation(pages.length), run })
        return
      }

      const ctrl = new AbortController()
      annotationControllers.current.set(docId, ctrl)
      const started = new Date()
      // A document is annotated for at most annotateTimeoutS (2 minutes by default); then it is stopped.
      const limitS = configRef.current?.annotateTimeoutS ?? 120
      let timedOut = false
      const timer = window.setTimeout(() => {
        timedOut = true
        ctrl.abort()
      }, limitS * 1000)
      updateDoc(docId, {
        status: 'annotating',
        error: undefined,
        annotateProgress: { done: 0, total: 1, startedAt: started.getTime(), limitS },
      })
      try {
        const tagger =
          tagged.length > 0
            ? await annotateInBatches(api.annotate, { taxid: settings.taxid, categories: tagged, pages }, ctrl.signal, (done, total) => {
                if (!ctrl.signal.aborted) updateDoc(docId, { annotateProgress: { done, total, startedAt: started.getTime(), limitS } })
              })
            : emptyAnnotation(pages.length)
        if (ctrl.signal.aborted) return
        if (tagger.pages.length !== pages.length) {
          throw new Error('The annotation service returned an unexpected number of pages.')
        }
        const annotation = terms.length ? addCustomMatches(tagger, pages, terms) : tagger
        const run: AnnotationRun = {
          at: started.toISOString(),
          ms: Date.now() - started.getTime(),
          requests: tagged.length > 0 ? pageBatches(pages).length : 0,
          pages: pages.length,
          characters: pages.reduce((n, p) => n + p.length, 0),
        }
        updateDoc(docId, { ...done, status: 'annotated', annotation, run, annotateProgress: undefined })
        resolveNewProteins(annotation)
      } catch (e) {
        if (timedOut) {
          updateDoc(docId, {
            status: 'error',
            annotateProgress: undefined,
            error: `Annotation was stopped after ${fmtDuration(limitS)}, the time limit per document. The document may be too long: try fewer entity types, or split it, and click Retry.`,
          })
        } else if (!ctrl.signal.aborted) updateDoc(docId, { status: 'error', error: errorMessage(e), annotateProgress: undefined })
      } finally {
        window.clearTimeout(timer)
        if (annotationControllers.current.get(docId) === ctrl) annotationControllers.current.delete(docId)
      }
    },
    [updateDoc, resolveNewProteins],
  )

  /** Called by the viewer once per document with the exact pdf.js page texts; starts annotation. */
  const onPageTexts = useCallback(
    (docId: string, pages: string[]) => {
      const doc = docsRef.current.find((d) => d.info.id === docId)
      if (!doc || doc.pageTexts) return
      // Keep docsRef in step at once, so a second call before the next render is ignored too.
      docsRef.current = docsRef.current.map((d) => (d.info.id === docId ? { ...d, pageTexts: pages } : d))
      updateDoc(docId, { pageTexts: pages })
      void runAnnotation(docId, pages)
    },
    [updateDoc, runAnnotation],
  )

  const annotatePending = () => {
    const settings = { taxid, categories, customTerms: customSignature }
    for (const doc of docs) {
      // A document whose PDF could not be shown is retried from the document list instead.
      if (viewerFailed.current.has(doc.info.id)) continue
      if (doc.pageTexts && needsAnnotation(doc, settings)) void runAnnotation(doc.info.id, doc.pageTexts)
    }
  }

  /** The viewer could not load or render the PDF (e.g. it expired on the server): show the error on the document. */
  const onLoadError = useCallback((docId: string, message: string) => {
    viewerFailed.current.add(docId)
    annotationControllers.current.get(docId)?.abort()
    annotationControllers.current.delete(docId)
    updateDoc(docId, { status: 'error', error: message || 'The document could not be displayed.' })
  }, [updateDoc])

  /** Retry after an error: load the PDF again if the viewer failed, otherwise annotate again. */
  const retryDoc = (docId: string) => {
    const doc = docsRef.current.find((d) => d.info.id === docId)
    if (!doc) return
    if (viewerFailed.current.has(docId)) {
      viewerFailed.current.delete(docId)
      setViewerGenerations((g) => ({ ...g, [docId]: (g[docId] ?? 0) + 1 }))
      if (doc.pageTexts && !doc.annotation) void runAnnotation(docId, doc.pageTexts)
      else updateDoc(docId, { status: doc.annotation ? 'annotated' : 'ready', error: undefined })
      return
    }
    if (doc.pageTexts) void runAnnotation(docId, doc.pageTexts)
  }

  // --- organism of documents ---------------------------------------------------
  /** Asks which organism documents are about (a dialog); resolves with the organism per item key, or null if cancelled. */
  const askOrganism = (items: { key: string; name: string }[], mode: OrganismRequest['mode'], initial: number) =>
    new Promise<Record<string, number> | null>((resolve) => {
      setOrganismRequests((q) => [...q, { items, mode, initial, resolve }])
    })

  const answerOrganism = (choice: Record<string, number> | null) => {
    setOrganismRequests((q) => {
      q[0]?.resolve(choice)
      return q.slice(1)
    })
  }

  /** Another organism for one document: it is annotated again with it. */
  const changeOrganism = async (docId: string) => {
    const doc = docsRef.current.find((d) => d.info.id === docId)
    if (!doc) return
    // The organism dialog is not part of the full-screen area.
    if (fullscreenElement()) await document.exitFullscreen?.().catch(() => undefined)
    const choice = await askOrganism([{ key: docId, name: doc.info.name }], 'change', organismOf(doc, settingsRef.current))
    if (!choice) return
    const organism = choice[docId]
    docsRef.current = docsRef.current.map((d) => (d.info.id === docId ? { ...d, organism } : d))
    updateDoc(docId, { organism })
    const fresh = docsRef.current.find((d) => d.info.id === docId)
    if (fresh?.pageTexts && !viewerFailed.current.has(docId)) void runAnnotation(docId, fresh.pageTexts)
  }

  // --- adding documents -------------------------------------------------------
  const addDocument = useCallback((info: DocumentInfo, makeActive: boolean, organism: number) => {
    const doc: LoadedDocument = { info, status: 'ready', organism }
    docsRef.current = [...docsRef.current, doc]
    setDocs((prev) => (prev.some((d) => d.info.id === info.id) ? prev : [...prev, doc]))
    setActiveDocId((cur) => (makeActive || cur === null ? info.id : cur))
    // A new document is shown: leave the "Add documents" view.
    if (makeActive) setAddOpen(false)
  }, [])

  /** Documents loaded plus uploads still in progress (failed uploads do not count). */
  const occupied = () =>
    docsRef.current.length + uploadsRef.current.filter((u) => u.status !== 'error').length

  const setUpload = (localId: string, patch: Partial<PendingUpload>) =>
    setUploads((prev) => prev.map((u) => (u.localId === localId ? { ...u, ...patch } : u)))

  const pumpUploads = () => {
    while (runningUploads.current < UPLOAD_CONCURRENCY && uploadQueue.current.length > 0) {
      const job = uploadQueue.current.shift()!
      const ctrl = new AbortController()
      uploadControllers.current.set(job.localId, ctrl)
      runningUploads.current++
      // The server converts for at most convertTimeoutS (2 minutes by default); the browser waits a little longer
      // once the file is sent, then gives up, so a hanging request never blocks the list.
      const limitS = configRef.current?.convertTimeoutS ?? 120
      let timedOut = false
      let timer: number | undefined
      const startConverting = () => {
        if (timer !== undefined) return
        setUpload(job.localId, { sent: 1, convertingSince: Date.now(), convertLimitS: limitS })
        timer = window.setTimeout(() => {
          timedOut = true
          ctrl.abort()
        }, (limitS + 30) * 1000)
      }
      let lastPct = -1
      setUpload(job.localId, { status: 'uploading', sent: job.file ? 0 : undefined })
      if (!job.file) startConverting()
      const created = job.file
        ? api.uploadDocument(job.file, ctrl.signal, (f) => {
            if (f >= 1) return startConverting()
            const pct = Math.floor(f * 100)
            if (pct !== lastPct) {
              lastPct = pct
              setUpload(job.localId, { sent: f })
            }
          })
        : job.article
          ? api.fetchLiterature(job.article, ctrl.signal)
          : api.loadExample(job.example as string)
      created
        .then(
          (info) => {
            if (ctrl.signal.aborted) {
              void api.deleteDocument(info.id).catch(() => undefined)
              return
            }
            uploadsRef.current = uploadsRef.current.filter((u) => u.localId !== job.localId)
            setUploads((prev) => prev.filter((u) => u.localId !== job.localId))
            addDocument(info, job.makeActive, job.organism)
          },
          (e) => {
            if (timedOut) {
              setUpload(job.localId, {
                status: 'error',
                error: `The server did not finish converting this file within ${fmtDuration(limitS)}, so it was stopped. Try a smaller file, or save it as PDF.`,
              })
            } else if (!ctrl.signal.aborted) setUpload(job.localId, { status: 'error', error: errorMessage(e) })
          },
        )
        .finally(() => {
          window.clearTimeout(timer)
          runningUploads.current--
          uploadControllers.current.delete(job.localId)
          pumpUploads()
        })
    }
  }

  /**
   * Validates the files against the server limits, asks for their organism, then queues them. Returns the refused
   * files at once (the organism is asked afterwards; cancelling adds nothing).
   */
  const startUploads = async (files: File[]): Promise<RejectedFile[]> => {
    if (!config) return files.map((f) => ({ name: f.name, reason: 'The server is not reachable yet.' }))
    const checked = validateFiles(files, config, occupied())
    // Before anything is uploaded: does each file's content match its format? (The server checks again.)
    const contents = await checkFileContents(checked.accepted)
    const accepted = contents.accepted
    const rejected = [...checked.rejected, ...contents.rejected]
    if (accepted.length === 0) return rejected
    const keyed = accepted.map((file) => ({ file, key: `file-${++sequence.current}` }))
    void askOrganism(keyed.map(({ file, key }) => ({ key, name: file.name })), 'add', settingsRef.current.taxid).then((choice) => {
      if (!choice) return
      setTaxid(choice[keyed[0].key])
      const pending: PendingUpload[] = keyed.map(({ file }) => ({
        localId: `upload-${++sequence.current}`,
        name: file.name,
        size: file.size,
        status: 'queued',
      }))
      keyed.forEach(({ file, key }, i) =>
        uploadQueue.current.push({ localId: pending[i].localId, file, makeActive: i === 0, organism: choice[key] }),
      )
      uploadsRef.current = [...uploadsRef.current, ...pending]
      setUploads((prev) => [...prev, ...pending])
      pumpUploads()
    })
    return rejected
  }

  const cancelUpload = (localId: string) => {
    uploadQueue.current = uploadQueue.current.filter((j) => j.localId !== localId)
    uploadControllers.current.get(localId)?.abort()
    uploadsRef.current = uploadsRef.current.filter((u) => u.localId !== localId)
    setUploads((prev) => prev.filter((u) => u.localId !== localId))
  }

  const addText = async (text: string, name?: string): Promise<boolean> => {
    if (!config) throw new Error('The server is not reachable yet.')
    if (occupied() >= config.maxFiles) {
      throw new Error(`At most ${config.maxFiles} documents can be loaded at a time. Remove a document to make room.`)
    }
    const pastedCount = docsRef.current.filter((d) => d.info.name.startsWith('Pasted text')).length
    const docName = name ?? `Pasted text ${pastedCount + 1}`
    const choice = await askOrganism([{ key: 'text', name: docName }], 'add', settingsRef.current.taxid)
    if (!choice) return false
    setTaxid(choice.text)
    const info = await api.createTextDocument(text, docName)
    addDocument(info, true, choice.text)
    return true
  }

  /** An article from Europe PMC (asks the organism first, like every new document). */
  /** Adds articles chosen from the literature previews: asks their organism, then fetches them (queued). */
  const addArticles = async (articles: ArticlePreview[]): Promise<boolean> => {
    if (!config) throw new Error('The server is not reachable yet.')
    const room = config.maxFiles - occupied()
    if (room <= 0) {
      throw new Error(`At most ${config.maxFiles} documents can be loaded at a time. Remove a document to make room.`)
    }
    const picked = articles.slice(0, room)
    const short = (a: ArticlePreview) => {
      const t = a.title.length > 90 ? `${a.title.slice(0, 89).trimEnd()}…` : a.title
      return `${t}${a.year ? ` (${a.year})` : ''}`
    }
    const keyed = picked.map((a) => ({ a, key: `article-${++sequence.current}` }))
    const choice = await askOrganism(keyed.map(({ a, key }) => ({ key, name: short(a) })), 'add', settingsRef.current.taxid)
    if (!choice) return false
    setTaxid(choice[keyed[0].key])
    const pending: PendingUpload[] = keyed.map(({ a }) => ({
      localId: `upload-${++sequence.current}`,
      name: short(a),
      size: 0,
      status: 'queued',
      kind: 'article',
    }))
    keyed.forEach(({ a, key }, i) =>
      uploadQueue.current.push({ localId: pending[i].localId, article: a.id, makeActive: i === 0, organism: choice[key] }),
    )
    uploadsRef.current = [...uploadsRef.current, ...pending]
    setUploads((prev) => [...prev, ...pending])
    pumpUploads()
    return true
  }

  // ---- sessions: save everything to one file, and open it again later ----------------------------------
  const [sessionStatus, setSessionStatus] = useState<{ text: string; kind: 'info' | 'error' } | null>(null)
  const [sessionBusy, setSessionBusy] = useState(false)

  const saveSession = async () => {
    const current = docsRef.current.filter((d) => d.status !== 'uploading')
    if (current.length === 0) return
    setSessionBusy(true)
    setSessionStatus({ text: 'Preparing the session file…', kind: 'info' })
    try {
      const { text, missingPdfs } = await buildSession(
        current,
        { taxid: settingsRef.current.taxid, categories: settingsRef.current.categories },
        selected,
        proteinInfo,
        config?.version ?? '',
        async (d) => {
          const res = await fetch(api.apiPath(d.info.pdfUrl))
          return res.ok ? res.blob() : null
        },
        (done, total) => setSessionStatus({ text: `Preparing the session file… ${done}/${total} documents`, kind: 'info' }),
      )
      const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }))
      const a = document.createElement('a')
      a.href = url
      a.download = sessionFileName()
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 0)
      const mb = (text.length / (1024 * 1024)).toFixed(1)
      setSessionStatus(
        missingPdfs.length
          ? {
              kind: 'error',
              text: `Saved (${mb} MB), but the PDF of ${missingPdfs.join(', ')} could not be downloaded (it may have expired); that document will not reopen.`,
            }
          : { kind: 'info', text: `Session saved (${current.length} ${current.length === 1 ? 'document' : 'documents'}, ${mb} MB).` },
      )
    } catch {
      setSessionStatus({ kind: 'error', text: 'The session could not be saved. Please try again.' })
    } finally {
      setSessionBusy(false)
    }
  }

  const downloadReport = () => {
    const html = buildReportHtml(docsRef.current, organisms, config, proteinInfo, selected)
    const url = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }))
    const a = document.createElement('a')
    a.href = url
    a.download = reportFileName()
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 0)
    setSessionStatus({ kind: 'info', text: 'Report downloaded: open it in a browser, or print it to PDF.' })
  }

  const openSession = async (file: File) => {
    if (!config) return
    setSessionBusy(true)
    setSessionStatus({ text: `Opening ${file.name}…`, kind: 'info' })
    try {
      const session = parseSession(await file.text())
      const room = config.maxFiles - occupied()
      const withPdf = session.documents.filter((d) => d.pdf)
      const skipped = session.documents.length - withPdf.length
      if (withPdf.length === 0) throw new Error('The session contains no documents that can be opened.')
      if (withPdf.length > room) {
        throw new Error(
          `The session has ${withPdf.length} documents but there is room for ${room} (at most ${config.maxFiles}). Remove some documents first.`,
        )
      }
      // An empty workspace takes the session's settings, so its documents count as annotated.
      if (docsRef.current.length === 0) {
        setTaxid(session.settings.taxid)
        setCategories(session.settings.categories)
        settingsRef.current = { taxid: session.settings.taxid, categories: session.settings.categories }
      }
      setProteinInfo((prev) => ({ ...session.proteinInfo, ...prev }))
      let opened = 0
      const failed: string[] = []
      for (const saved of withPdf) {
        setSessionStatus({ text: `Opening ${file.name}… ${opened + failed.length + 1}/${withPdf.length}: ${saved.name}`, kind: 'info' })
        try {
          const stem = saved.name.replace(/\.[^.]+$/, '') || 'document'
          const pdf = new File([base64ToBytes(saved.pdf!)], `${stem}.pdf`, { type: 'application/pdf' })
          const uploaded = await api.uploadDocument(pdf)
          const info: DocumentInfo = {
            ...uploaded,
            name: saved.name,
            sourceFormat: saved.sourceFormat,
            warnings: saved.warnings,
            ...(saved.sections?.length ? { sections: saved.sections } : {}),
          }
          const annotated = !!(saved.annotation && saved.pageTexts)
          const doc: LoadedDocument = {
            info,
            status: annotated ? 'annotated' : 'ready',
            organism: saved.organism,
            ...(annotated
              ? { pageTexts: saved.pageTexts, annotation: saved.annotation, taxid: saved.taxid, categories: saved.categories, run: saved.run }
              : {}),
          }
          docsRef.current = [...docsRef.current, doc]
          setDocs((prev) => [...prev, doc])
          setActiveDocId((cur) => cur ?? info.id)
          opened++
        } catch (e) {
          failed.push(`${saved.name} (${errorMessage(e)})`)
        }
      }
      setSelected((prev) => new Set([...prev, ...session.selected]))
      const notes = [
        skipped ? `${skipped} without a saved PDF were skipped` : '',
        failed.length ? `could not open ${failed.join('; ')}` : '',
      ].filter(Boolean)
      setSessionStatus({
        kind: failed.length ? 'error' : 'info',
        text: `Opened ${opened} ${opened === 1 ? 'document' : 'documents'} from the session of ${new Date(session.savedAt).toLocaleString()}${notes.length ? `; ${notes.join('; ')}` : ''}.`,
      })
    } catch (e) {
      setSessionStatus({ kind: 'error', text: e instanceof Error ? e.message : 'The session could not be opened.' })
    } finally {
      setSessionBusy(false)
    }
  }

  /**
   * Opens bundled examples as new documents (converted on the server, like uploads, each in its own tab).
   * Unknown or unavailable examples and those beyond the document limit are refused; returns them.
   */
  const startExamples = (files: string[]): RejectedFile[] => {
    if (!config) return files.map((name) => ({ name, reason: 'The server is not reachable yet.' }))
    const checked = checkExamples(files, examples)
    const rejected = [...checked.rejected]
    const room = Math.max(0, config.maxFiles - occupied())
    for (const name of checked.accepted.slice(room)) {
      rejected.push({
        name,
        reason: `At most ${config.maxFiles} documents can be loaded at a time. Remove a document to make room.`,
      })
    }
    const accepted = checked.accepted.slice(0, room)
    if (accepted.length === 0) return rejected
    const label = (file: string) => examples?.find((e) => e.file === file)?.label ?? file
    void askOrganism(accepted.map((file) => ({ key: file, name: label(file) })), 'add', settingsRef.current.taxid).then((choice) => {
      if (!choice) return
      setTaxid(choice[accepted[0]])
      const pending: PendingUpload[] = accepted.map((file) => ({
        localId: `upload-${++sequence.current}`,
        name: file,
        size: examples?.find((e) => e.file === file)?.sizeBytes ?? 0,
        status: 'queued',
        example: file,
      }))
      accepted.forEach((example, i) =>
        uploadQueue.current.push({ localId: pending[i].localId, example, makeActive: i === 0, organism: choice[example] }),
      )
      uploadsRef.current = [...uploadsRef.current, ...pending]
      setUploads((prev) => [...prev, ...pending])
      pumpUploads()
    })
    return rejected
  }

  /** Examples menu: open one example; returns why it was refused, or null. */
  const openExample = (file: string): string | null => {
    const rejected = startExamples([file])
    return rejected.length > 0 ? rejected[0].reason : null
  }

  // Links such as #/annotate?example=pdf_file_1.pdf (or example=a,b) open those examples, once: the
  // parameter is removed from the address straight away, so reloading the page does not open them again.
  const linkedExamples = useRef<string[]>([])
  const [linkedTick, setLinkedTick] = useState(0)
  useEffect(() => {
    const take = () => {
      const files = parseExampleParam(window.location.hash)
      if (files.length === 0) return
      const { pathname, search, hash } = window.location
      window.history.replaceState(window.history.state, '', `${pathname}${search}${stripExampleParam(hash)}`)
      linkedExamples.current.push(...files)
      setLinkedTick((t) => t + 1)
    }
    take()
    window.addEventListener('hashchange', take)
    return () => window.removeEventListener('hashchange', take)
  }, [])
  useEffect(() => {
    // Wait for the configuration (limits) and the example list (or its failure).
    if (!config || (examples === null && examplesError === null) || linkedExamples.current.length === 0) return
    const files = linkedExamples.current
    linkedExamples.current = []
    const refused: PendingUpload[] = startExamples(files).map((r) => ({
      localId: `upload-${++sequence.current}`,
      name: r.name,
      size: 0,
      status: 'error',
      error: r.reason,
      example: r.name,
    }))
    if (refused.length > 0) {
      uploadsRef.current = [...uploadsRef.current, ...refused]
      setUploads((prev) => [...prev, ...refused])
    }
    // startExamples is recreated on every render and reads the latest state; it is deliberately not a dependency.
  }, [config, examples, examplesError, linkedTick])

  /**
   * Compare runs: a copy of a document (same PDF on the server, a new tab) annotated with another organism.
   * Copies have ids "<server id>~<n>"; the server document is deleted only with its last tab.
   */
  const duplicateDocument = async (docId: string) => {
    if (!config) return
    const doc = docsRef.current.find((d) => d.info.id === docId)
    if (!doc?.pageTexts) return
    if (occupied() >= config.maxFiles) {
      setSessionStatus({ kind: 'error', text: `At most ${config.maxFiles} documents can be loaded at a time.` })
      return
    }
    if (fullscreenElement()) await document.exitFullscreen?.().catch(() => undefined)
    const current = organismOf(doc, settingsRef.current)
    const choice = await askOrganism([{ key: docId, name: `${doc.info.name} (copy)` }], 'add', current)
    if (!choice) return
    const organism = choice[docId]
    const serverId = serverIdOf(doc.info.id)
    const copies = docsRef.current.filter((d) => serverIdOf(d.info.id) === serverId).length
    const stem = doc.info.name.replace(/ \[[^\]]*\]$/, '')
    const label = organismName(organisms, organism).replace(/ \(.*\)$/, '')
    const copy: LoadedDocument = {
      info: { ...doc.info, id: `${serverId}~${copies + 1}`, name: `${stem} [${label}]` },
      status: 'ready',
      organism,
      pageTexts: doc.pageTexts,
    }
    docsRef.current = [...docsRef.current, copy]
    setDocs((prev) => [...prev, copy])
    setActiveDocId(copy.info.id)
    void runAnnotation(copy.info.id, doc.pageTexts)
  }

  // ---- yes/no questions (closing a document) ----
  const [confirmRequest, setConfirmRequest] = useState<ConfirmRequest | null>(null)
  const askConfirm = (r: Omit<ConfirmRequest, 'resolve'>) =>
    new Promise<boolean>((resolve) =>
      setConfirmRequest((prev) => {
        prev?.resolve(false) // a newer question replaces an unanswered one: that one is answered No
        return { ...r, resolve }
      }),
    )
  const answerConfirm = useCallback(
    (yes: boolean) =>
      setConfirmRequest((cur) => {
        cur?.resolve(yes)
        return null
      }),
    [],
  )
  /** Closes a document's tab after "Are you sure?": its annotations are discarded and the server copy deleted. */
  const closeDocument = async (docId: string) => {
    const doc = docsRef.current.find((d) => d.info.id === docId)
    if (!doc) return
    // The question is not part of the full-screen area.
    if (fullscreenElement()) await document.exitFullscreen?.().catch(() => undefined)
    const yes = await askConfirm({
      title: 'Close this document?',
      message: `“${doc.info.name}” and its annotations will be removed from OnTheFly${
        doc.annotation ? ' (save a session first if you want to keep them)' : ''
      }. This cannot be undone.`,
      yes: 'Yes, close it',
      no: 'No, keep it',
    })
    if (yes) removeDocument(docId)
  }

  const removeDocument = (docId: string) => {
    annotationControllers.current.get(docId)?.abort()
    annotationControllers.current.delete(docId)
    const index = docs.findIndex((d) => d.info.id === docId)
    const rest = docs.filter((d) => d.info.id !== docId)
    docsRef.current = docsRef.current.filter((d) => d.info.id !== docId)
    setDocs((prev) => prev.filter((d) => d.info.id !== docId))
    setActiveDocId((cur) => (cur !== docId ? cur : (rest[Math.min(index, rest.length - 1)]?.info.id ?? null)))
    setFocus((f) => (f?.docId === docId ? null : f))
    viewerFailed.current.delete(docId)
    // Not fatal: the server deletes stored documents after the retention period anyway. A document shared with
    // copies (compare runs) is kept until its last tab is closed.
    const serverId = serverIdOf(docId)
    if (!docsRef.current.some((d) => serverIdOf(d.info.id) === serverId)) api.deleteDocument(serverId).catch(() => undefined)
  }

  // Drop selected entities that no longer occur in any document (removed or re-annotated).
  useEffect(() => {
    const present = presentRefKeys(docs)
    setSelected((prev) => pruneSelection(prev, present))
    setActiveSections((prev) => pruneActiveSections(prev, docs))
  }, [docs])

  // --- selection, legend, focus ----------------------------------------------
  const onSelect = useCallback((keys: RefKey[], on: boolean) => setSelected((prev) => toggleKeys(prev, keys, on)), [])

  const toggleVisible = (keys: CategoryKey[], on: boolean) =>
    setVisibleCategories((prev) => {
      const next = new Set(prev)
      keys.forEach((k) => (on ? next.add(k) : next.delete(k)))
      return next
    })

  /** Show a sheet of a spreadsheet. Picking a sheet narrows the entity table to it, unless "All documents" is shown. */
  const changeSheet = useCallback((docId: string, index: number | null) => {
    setActiveSections((prev) => (prev[docId] === index ? prev : { ...prev, [docId]: index }))
    if (index !== null) setScope((s) => (s === 'document' ? 'sheet' : s))
  }, [])

  /** Jump to a mention: its document, and its sheet when the sheet shown does not contain it. */
  const focusMention = useCallback((m: Mention) => {
    // Jumping to a mention from the table shows the document.
    setMainView('document')
    setActiveDocId(m.docId)
    const doc = docsRef.current.find((d) => d.info.id === m.docId)
    if (doc && sectionsOf(doc.info).length > 0) {
      setActiveSections((prev) => {
        const current = prev[m.docId] ?? null
        const next = sectionIndexForFocus(doc.info, current, m.page)
        return next === current ? prev : { ...prev, [m.docId]: next }
      })
    }
    setFocus({ docId: m.docId, target: { page: m.page, start: m.start, end: m.end, nonce: ++sequence.current } })
    // In the stacked layout the viewer may be off screen.
    if (window.matchMedia?.(STACKED_QUERY).matches) {
      viewerPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
  }, [])

  // --- derived values ---------------------------------------------------------
  const activeDoc = docs.find((d) => d.info.id === activeDocId)
  const activeSection = activeDoc ? activeSectionOf(activeDoc.info, activeSections[activeDoc.info.id]) : null
  const settings = { taxid, categories, customTerms: customSignature }
  const pendingCount = docs.filter((d) => needsAnnotation(d, settings)).length
  const staleCount = docs.filter((d) => d.status === 'annotated' && needsAnnotation(d, settings)).length
  const legendCategories = useMemo(
    () => new Set<CategoryKey>([...categories, ...docs.flatMap((d) => d.categories ?? [])]),
    [categories, docs],
  )
  const activeCounts = useMemo(() => countsByCategory(activeDoc, activeSection), [activeDoc, activeSection])
  // Distinct entities of the document (or sheet) on screen, shown on the Entities tab.
  const entityCount = useMemo(
    () => (activeDoc?.annotation && activeDoc.pageTexts ? groupEntities(docs, activeDoc.info.id, activeSection).length : null),
    [docs, activeDoc, activeSection],
  )
  const activeAnnotating = !!activeDoc && (activeDoc.status === 'annotating' || (activeDoc.status === 'ready' && !activeDoc.pageTexts))
  const flameUrl = config?.flameUrl || DEFAULT_FLAME_URL
  const activateDoc = (docId: string) => {
    setAddOpen(false)
    setActiveDocId(docId)
  }
  const occupiedCount = docs.length + uploads.filter((u) => u.status !== 'error').length
  // The "Add documents" cards: always without documents, otherwise on request (+ Add documents).
  const showAdd = docs.length === 0 || addOpen
  const loadingExamples = useMemo(
    () => new Set(uploads.flatMap((u) => (u.example && u.status !== 'error' ? [u.example] : []))),
    [uploads],
  )

  return (
    <ThemeContext.Provider value={theme}>
    <div className="app">
      <a
        className="skip-link"
        href="#/annotate"
        onClick={(e) => {
          e.preventDefault()
          document.getElementById('main')?.focus()
        }}
      >
        Skip to content
      </a>
      <Header route={route} flameUrl={flameUrl} theme={theme} themePref={themePref} onThemePref={setThemePref} />

      <main id="main" tabIndex={-1}>
        {configError && (
          <div className="banner banner-error" role="alert">
            <span>The OnTheFly server could not be reached: {configError}</span>
            <button type="button" className="btn btn-secondary" onClick={loadConfig}>
              Retry
            </button>
          </div>
        )}

        {/* The workspace stays mounted on the Help and About pages, so documents keep their state and scroll position. */}
        <div
          className={`workspace${sidebarLayout.hidden ? ' sidebar-hidden' : ''}`}
          hidden={route !== 'annotate'}
          ref={workspaceRef}
          style={sidebarLayout.width !== null ? ({ '--sidebar-w': `${sidebarLayout.width}px` } as CSSProperties) : undefined}
        >
          <aside className="sidebar" id="otf-sidebar" aria-label="Documents and annotation options" ref={sidebarRef}>
            <section className="panel-section" aria-labelledby="docs-heading">
              <h2 id="docs-heading" className="section-title">
                Documents{' '}
                {config && (
                  <span className="section-count">
                    {docs.length}/{config.maxFiles}
                  </span>
                )}
              </h2>
              <button
                type="button"
                className={`btn btn-add-docs${showAdd ? ' is-active' : ''}`}
                onClick={() => setAddOpen(true)}
                aria-pressed={showAdd}
              >
                <span aria-hidden="true">+</span> Add documents
              </button>
              <DocumentList
                docs={docs}
                uploads={uploads}
                activeDocId={showAdd ? null : activeDocId}
                onActivate={activateDoc}
                onRemove={(id) => void closeDocument(id)}
                onRetry={retryDoc}
                onCancelUpload={cancelUpload}
                organismLabel={(d) => organismName(organisms, organismOf(d, settings))}
                onChangeOrganism={(id) => void changeOrganism(id)}
                onDuplicate={(id) => void duplicateDocument(id)}
              />
            </section>

            <section className="panel-section" aria-labelledby="options-heading">
              <h2 id="options-heading" className="section-title">
                Annotation settings
              </h2>
              <AnnotationOptions
                organisms={organisms}
                organismsError={organismsError}
                taxid={taxid}
                onTaxid={setTaxid}
                categories={categories}
                onCategories={setCategories}
                customTermsText={customTermsText}
                onCustomTermsText={setCustomTermsText}
                customTermCount={customTerms.length}
                pendingCount={pendingCount}
                staleCount={staleCount}
                onAnnotate={annotatePending}
              />
            </section>

            <section className="panel-section" aria-labelledby="save-heading">
              <h2 id="save-heading" className="section-title">
                Save and export
              </h2>
              <SessionControls
                canSave={docs.some((d) => d.status !== 'uploading')}
                busy={sessionBusy}
                onSave={() => void saveSession()}
                onOpen={(f) => void openSession(f)}
                onReport={downloadReport}
                canReport={docs.some((d) => d.annotation)}
                status={sessionStatus}
              />
            </section>
          </aside>
          <SidebarResizer
            workspace={workspaceRef}
            sidebar={sidebarRef}
            width={sidebarLayout.width}
            onWidth={sidebarLayout.setWidth}
            hidden={sidebarLayout.hidden}
            onHidden={sidebarLayout.setHidden}
            sidebarId="otf-sidebar"
          />

          <section className="viewer-panel" aria-label="Document and entities" ref={viewerPanelRef}>
            {docs.length > 0 && (
              <DocumentTabs
                docs={docs}
                activeDocId={activeDocId}
                onActivate={activateDoc}
                addOpen={showAdd}
                onAdd={() => setAddOpen(true)}
                onClose={(id) => void closeDocument(id)}
              />
            )}
            {/* Both stay mounted: what was typed in the cards, and the open documents, survive switching. */}
            <div className="add-wrap" hidden={!showAdd}>
                <AddDocuments
                  config={config}
                  count={occupiedCount}
                  onFiles={startUploads}
                  onAddText={addText}
                  onAddArticles={addArticles}
                  onOpenSession={(f) => void openSession(f)}
                  examples={examples}
                  examplesError={examplesError}
                  onRetryExamples={loadExamples}
                  onExample={openExample}
                  loadingExamples={loadingExamples}
                  busy={uploads.some((u) => u.status !== 'error')}
                  onClose={docs.length > 0 ? () => setAddOpen(false) : undefined}
                />
            </div>
            {docs.length > 0 && (
              <div className="docs-wrap" hidden={showAdd}>
                {activeDoc && (
                  <SheetTabs
                    info={activeDoc.info}
                    active={activeSections[activeDoc.info.id] ?? null}
                    onChange={changeSheet}
                  />
                )}
                <div className="view-bar">
                  <ViewTabs view={mainView} onChange={setMainView} entityCount={entityCount} annotating={activeAnnotating} />
                  {activeDoc && (
                    <div className="doc-organism">
                      <span>
                        Organism: <strong>{organismName(organisms, organismOf(activeDoc, settings))}</strong>
                        {activeDoc.status === 'annotated' && activeDoc.taxid !== organismOf(activeDoc, settings) && ' (not annotated with it yet)'}
                      </span>
                      <button
                        type="button"
                        className="btn btn-link"
                        title="Change the organism of this document and annotate it again"
                        onClick={() => void changeOrganism(activeDoc.info.id)}
                      >
                        Change organism…
                      </button>
                    </div>
                  )}
                  {/* In the Document view the button sits next to the zoom buttons of the viewer. */}
                  {mainView !== 'document' && <FullscreenButton target={viewerPanelRef} />}
                </div>
                {/* Both panes stay mounted; the hidden one keeps its scroll position and rendered pages. */}
                <div className="view-panes">
                  <div
                    id={VIEW_PANEL_ID('document')}
                    role="tabpanel"
                    aria-labelledby={VIEW_TAB_ID('document')}
                    className={`view-pane view-pane-document${mainView === 'document' ? '' : ' is-hidden'}`}
                    aria-hidden={mainView !== 'document'}
                  >
                    {activeDoc && (
                      <RunParameters
                        view="Document"
                        report={runReport([activeDoc], activeSection, organisms, config, documentViewParams(activeDoc, activeSection, visibleCategories))}
                      />
                    )}
                    {activeDoc && <OcrBanner doc={activeDoc} />}
                    <Legend
                      categories={legendCategories}
                      visible={visibleCategories}
                      onToggle={toggleVisible}
                      counts={activeCounts}
                    />
                    <div className="viewer-stack">
                      {docs.map((doc) => {
                        const active = doc.info.id === activeDocId
                        return (
                          <div
                            key={doc.info.id}
                            id={panelId(doc.info.id)}
                            role="tabpanel"
                            aria-labelledby={tabId(doc.info.id)}
                            className={`viewer-slot${active ? ' is-active' : ''}`}
                          >
                            <PdfViewer
                              key={viewerGenerations[doc.info.id] ?? 0}
                              doc={doc}
                              section={activeSectionOf(doc.info, activeSections[doc.info.id])}
                              onLoadError={onLoadError}
                              onPageTexts={onPageTexts}
                              proteinInfo={proteinInfo}
                              visibleCategories={visibleCategories}
                              selected={selected}
                              onSelect={onSelect}
                              focus={focus?.docId === doc.info.id ? focus.target : undefined}
                            />
                          </div>
                        )
                      })}
                    </div>
                  </div>
                  <div
                    id={VIEW_PANEL_ID('entities')}
                    role="tabpanel"
                    aria-labelledby={VIEW_TAB_ID('entities')}
                    className={`view-pane view-pane-entities${mainView === 'entities' ? '' : ' is-hidden'}`}
                    aria-hidden={mainView !== 'entities'}
                  >
                    <EntityPanel
                      docs={docs}
                      activeDocId={activeDocId}
                      activeSection={activeSection}
                      scope={scope}
                      onScope={setScope}
                      selected={selected}
                      onSelect={onSelect}
                      proteinInfo={proteinInfo}
                      onFocusMention={focusMention}
                      organisms={organisms}
                      config={config}
                    />
                  </div>
                  <div
                    id={VIEW_PANEL_ID('statistics')}
                    role="tabpanel"
                    aria-labelledby={VIEW_TAB_ID('statistics')}
                    className={`view-pane view-pane-entities${mainView === 'statistics' ? '' : ' is-hidden'}`}
                    aria-hidden={mainView !== 'statistics'}
                  >
                    {/* Rendered only while shown: the charts measure their width. */}
                    {mainView === 'statistics' && (
                      <Statistics
                        docs={docs}
                        activeDocId={activeDocId}
                        activeSection={activeSection}
                        scope={scope}
                        onScope={setScope}
                        proteinInfo={proteinInfo}
                        selected={selected}
                        onSelect={onSelect}
                        organisms={organisms}
                        config={config}
                      />
                    )}
                  </div>
                  <div
                    id={VIEW_PANEL_ID('network')}
                    role="tabpanel"
                    aria-labelledby={VIEW_TAB_ID('network')}
                    className={`view-pane view-pane-entities${mainView === 'network' ? '' : ' is-hidden'}`}
                    aria-hidden={mainView !== 'network'}
                  >
                    {/* Rendered only while shown: the network measures its width and runs a layout. */}
                    {mainView === 'network' && (
                      <NetworkView
                        onFocusMention={focusMention}
                        organisms={organisms}
                        config={config}
                        docs={docs}
                        activeDocId={activeDocId}
                        activeSection={activeSection}
                        scope={scope}
                        onScope={setScope}
                        proteinInfo={proteinInfo}
                        selected={selected}
                        onSelect={onSelect}
                      />
                    )}
                  </div>
                </div>
              </div>
            )}
          </section>
        </div>

        {route === 'flame' && (
          <FlameLists docs={docs} selected={selected} proteinInfo={proteinInfo} organisms={organisms} config={config} />
        )}
        {route === 'home' && <Home config={config} organisms={organisms} examples={examples} />}
        {route === 'help' && <Help config={config} organisms={organisms} examples={examples} />}
        {route === 'about' && <About config={config} />}
      </main>

      {route !== 'annotate' && <Footer version={config?.version} />}
      {confirmRequest && <ConfirmDialog request={confirmRequest} onAnswer={answerConfirm} />}
      {organismRequests[0] && (
        <OrganismDialog
          key={organismRequests[0].items.map((i) => i.key).join('|')}
          request={organismRequests[0]}
          organisms={organisms}
          onConfirm={(choice) => answerOrganism(choice)}
          onCancel={() => answerOrganism(null)}
        />
      )}
    </div>
    </ThemeContext.Provider>
  )
}
