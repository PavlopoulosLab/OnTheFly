// Application shell. App owns all state: server config and organisms, loaded documents, annotation
// settings, selection, protein names, legend visibility, entity-panel scope and focus requests.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import * as api from './api'
import { DEFAULT_CATEGORIES, DEFAULT_TAXID } from './categories'
import AnnotationOptions from './components/AnnotationOptions'
import DocumentList, { type PendingUpload } from './components/DocumentList'
import DocumentTabs, { panelId, tabId } from './components/DocumentTabs'
import EntityPanel, { type EntityScope } from './components/EntityPanel'
import { fetchExample, type ExampleFile } from './components/examples'
import { errorMessage, validateFiles, type RejectedFile } from './components/files'
import Footer from './components/Footer'
import Header, { DEFAULT_FLAME_URL } from './components/Header'
import Legend from './components/Legend'
import PasteText from './components/PasteText'
import UploadPanel from './components/UploadPanel'
import WelcomePanel from './components/WelcomePanel'
import {
  countsByCategory,
  emptyAnnotation,
  hasText,
  needsAnnotation,
  presentRefKeys,
  proteinIdsByTaxid,
  pruneSelection,
  toggleKeys,
  type AnnotationSettings,
} from './components/docState'
import { useHashRoute } from './components/route'
import About from './pages/About'
import Help from './pages/Help'
import type { Mention } from './tables/grouping'
import type {
  AnnotateResponse,
  AppConfig,
  CategoryKey,
  DocumentInfo,
  LoadedDocument,
  Organism,
  ProteinInfo,
  RefKey,
} from './types'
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

interface QueuedUpload {
  localId: string
  file: File
  /** Show the document as soon as it is ready (first file of a batch). */
  makeActive: boolean
}

export default function App() {
  const route = useHashRoute()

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

  // --- documents, settings, selection ---------------------------------------
  const [docs, setDocs] = useState<LoadedDocument[]>([])
  const [uploads, setUploads] = useState<PendingUpload[]>([])
  const [activeDocId, setActiveDocId] = useState<string | null>(null)
  const [selected, setSelected] = useState<Set<RefKey>>(() => new Set())
  const [proteinInfo, setProteinInfo] = useState<Record<string, ProteinInfo>>({})
  const [taxid, setTaxid] = useState(DEFAULT_TAXID)
  const [categories, setCategories] = useState<CategoryKey[]>(DEFAULT_CATEGORIES)
  const [visibleCategories, setVisibleCategories] = useState<ReadonlySet<CategoryKey>>(() => new Set(DEFAULT_CATEGORIES))
  const [scope, setScope] = useState<EntityScope>('document')
  const [focus, setFocus] = useState<FocusRequest | null>(null)

  // Latest values for asynchronous callbacks (uploads, annotation) without re-creating them.
  const settingsRef = useRef<AnnotationSettings>({ taxid, categories })
  const docsRef = useRef(docs)
  const uploadsRef = useRef(uploads)
  useEffect(() => {
    settingsRef.current = { taxid, categories }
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
  const runningUploads = useRef(0)
  const requestedProteins = useRef(new Set<string>())
  const sequence = useRef(0)
  const viewerPanelRef = useRef<HTMLElement>(null)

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

  /** Annotates one document with the current settings; a newer request for the same document cancels the older one. */
  const runAnnotation = useCallback(
    async (docId: string, pages: string[]) => {
      const settings = settingsRef.current
      if (settings.categories.length === 0) return
      annotationControllers.current.get(docId)?.abort()
      const done = { taxid: settings.taxid, categories: settings.categories, error: undefined }

      if (!hasText(pages)) {
        annotationControllers.current.delete(docId)
        updateDoc(docId, { ...done, status: 'annotated', annotation: emptyAnnotation(pages.length) })
        return
      }

      const ctrl = new AbortController()
      annotationControllers.current.set(docId, ctrl)
      updateDoc(docId, { status: 'annotating', error: undefined })
      try {
        const annotation = await api.annotate({ taxid: settings.taxid, categories: settings.categories, pages }, ctrl.signal)
        if (ctrl.signal.aborted) return
        if (annotation.pages.length !== pages.length) {
          throw new Error('The annotation service returned an unexpected number of pages.')
        }
        updateDoc(docId, { ...done, status: 'annotated', annotation })
        resolveNewProteins(annotation)
      } catch (e) {
        if (!ctrl.signal.aborted) updateDoc(docId, { status: 'error', error: errorMessage(e) })
      } finally {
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
    const settings = { taxid, categories }
    for (const doc of docs) {
      if (doc.pageTexts && needsAnnotation(doc, settings)) void runAnnotation(doc.info.id, doc.pageTexts)
    }
  }

  const retryDoc = (docId: string) => {
    const doc = docs.find((d) => d.info.id === docId)
    if (doc?.pageTexts) void runAnnotation(docId, doc.pageTexts)
  }

  // --- adding documents -------------------------------------------------------
  const addDocument = useCallback((info: DocumentInfo, makeActive: boolean) => {
    const doc: LoadedDocument = { info, status: 'ready' }
    docsRef.current = [...docsRef.current, doc]
    setDocs((prev) => (prev.some((d) => d.info.id === info.id) ? prev : [...prev, doc]))
    setActiveDocId((cur) => (makeActive || cur === null ? info.id : cur))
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
      setUpload(job.localId, { status: 'uploading' })
      api
        .uploadDocument(job.file, ctrl.signal)
        .then(
          (info) => {
            if (ctrl.signal.aborted) {
              void api.deleteDocument(info.id).catch(() => undefined)
              return
            }
            uploadsRef.current = uploadsRef.current.filter((u) => u.localId !== job.localId)
            setUploads((prev) => prev.filter((u) => u.localId !== job.localId))
            addDocument(info, job.makeActive)
          },
          (e) => {
            if (!ctrl.signal.aborted) setUpload(job.localId, { status: 'error', error: errorMessage(e) })
          },
        )
        .finally(() => {
          runningUploads.current--
          uploadControllers.current.delete(job.localId)
          pumpUploads()
        })
    }
  }

  /** Validates the files against the server limits, then queues the accepted ones. Returns the refused files. */
  const startUploads = (files: File[]): RejectedFile[] => {
    if (!config) return files.map((f) => ({ name: f.name, reason: 'The server is not reachable yet.' }))
    const { accepted, rejected } = validateFiles(files, config, occupied())
    const pending: PendingUpload[] = accepted.map((file) => ({
      localId: `upload-${++sequence.current}`,
      name: file.name,
      size: file.size,
      status: 'queued',
    }))
    accepted.forEach((file, i) => uploadQueue.current.push({ localId: pending[i].localId, file, makeActive: i === 0 }))
    uploadsRef.current = [...uploadsRef.current, ...pending]
    setUploads((prev) => [...prev, ...pending])
    pumpUploads()
    return rejected
  }

  const cancelUpload = (localId: string) => {
    uploadQueue.current = uploadQueue.current.filter((j) => j.localId !== localId)
    uploadControllers.current.get(localId)?.abort()
    uploadsRef.current = uploadsRef.current.filter((u) => u.localId !== localId)
    setUploads((prev) => prev.filter((u) => u.localId !== localId))
  }

  const addText = async (text: string, name?: string) => {
    if (!config) throw new Error('The server is not reachable yet.')
    if (occupied() >= config.maxFiles) {
      throw new Error(`At most ${config.maxFiles} documents can be loaded at a time. Remove a document to make room.`)
    }
    const pastedCount = docsRef.current.filter((d) => d.info.name.startsWith('Pasted text')).length
    const info = await api.createTextDocument(text, name ?? `Pasted text ${pastedCount + 1}`)
    addDocument(info, true)
  }

  const loadExample = async (example: ExampleFile) => {
    const file = await fetchExample(example)
    // An example written about another organism switches to it, unless other documents are already loaded.
    if (example.taxid && occupied() === 0) setTaxid(example.taxid)
    const rejected = startUploads([file])
    if (rejected.length > 0) throw new Error(rejected[0].reason)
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
    // Not fatal: the server deletes stored documents after the retention period anyway.
    api.deleteDocument(docId).catch(() => undefined)
  }

  // Drop selected entities that no longer occur in any document (removed or re-annotated).
  useEffect(() => {
    const present = presentRefKeys(docs)
    setSelected((prev) => pruneSelection(prev, present))
  }, [docs])

  // --- selection, legend, focus ----------------------------------------------
  const onSelect = useCallback((keys: RefKey[], on: boolean) => setSelected((prev) => toggleKeys(prev, keys, on)), [])

  const toggleVisible = (keys: CategoryKey[], on: boolean) =>
    setVisibleCategories((prev) => {
      const next = new Set(prev)
      keys.forEach((k) => (on ? next.add(k) : next.delete(k)))
      return next
    })

  const focusMention = useCallback((m: Mention) => {
    setActiveDocId(m.docId)
    setFocus({ docId: m.docId, target: { page: m.page, start: m.start, end: m.end, nonce: ++sequence.current } })
    // In the stacked layout the viewer may be off screen.
    if (window.matchMedia?.(STACKED_QUERY).matches) {
      viewerPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
  }, [])

  // --- derived values ---------------------------------------------------------
  const activeDoc = docs.find((d) => d.info.id === activeDocId)
  const settings = { taxid, categories }
  const pendingCount = docs.filter((d) => needsAnnotation(d, settings)).length
  const staleCount = docs.filter((d) => d.status === 'annotated' && needsAnnotation(d, settings)).length
  const legendCategories = useMemo(
    () => new Set<CategoryKey>([...categories, ...docs.flatMap((d) => d.categories ?? [])]),
    [categories, docs],
  )
  const activeCounts = useMemo(() => countsByCategory(activeDoc), [activeDoc])
  const flameUrl = config?.flameUrl || DEFAULT_FLAME_URL
  const occupiedCount = docs.length + uploads.filter((u) => u.status !== 'error').length

  return (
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
      <Header route={route} flameUrl={flameUrl} />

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
        <div className="workspace" hidden={route !== 'annotate'}>
          <aside className="sidebar" aria-label="Documents and annotation options">
            <section className="panel-section" aria-labelledby="add-heading">
              <h2 id="add-heading" className="section-title">
                Add documents
              </h2>
              <UploadPanel config={config} count={occupiedCount} onFiles={startUploads} onExample={loadExample} />
              <PasteText config={config} count={occupiedCount} onAdd={addText} />
            </section>

            <section className="panel-section" aria-labelledby="docs-heading">
              <h2 id="docs-heading" className="section-title">
                Documents{' '}
                {config && (
                  <span className="section-count">
                    {docs.length}/{config.maxFiles}
                  </span>
                )}
              </h2>
              <DocumentList
                docs={docs}
                uploads={uploads}
                activeDocId={activeDocId}
                onActivate={setActiveDocId}
                onRemove={removeDocument}
                onRetry={retryDoc}
                onCancelUpload={cancelUpload}
              />
            </section>

            <section className="panel-section" aria-labelledby="options-heading">
              <h2 id="options-heading" className="section-title">
                Annotation options
              </h2>
              <AnnotationOptions
                organisms={organisms}
                organismsError={organismsError}
                taxid={taxid}
                onTaxid={setTaxid}
                categories={categories}
                onCategories={setCategories}
                pendingCount={pendingCount}
                staleCount={staleCount}
                onAnnotate={annotatePending}
              />
            </section>
          </aside>

          <section className="viewer-panel" aria-label="Document viewer" ref={viewerPanelRef}>
            {docs.length === 0 ? (
              <WelcomePanel config={config} busy={uploads.some((u) => u.status !== 'error')} />
            ) : (
              <>
                <DocumentTabs docs={docs} activeDocId={activeDocId} onActivate={setActiveDocId} />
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
                          doc={doc}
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
              </>
            )}
          </section>

          <aside className="entity-panel" aria-label="Entities">
            <EntityPanel
              docs={docs}
              activeDocId={activeDocId}
              scope={scope}
              onScope={setScope}
              selected={selected}
              onSelect={onSelect}
              proteinInfo={proteinInfo}
              onFocusMention={focusMention}
              organisms={organisms}
              config={config}
            />
          </aside>
        </div>

        {route === 'help' && <Help config={config} organisms={organisms} />}
        {route === 'about' && <About config={config} />}
      </main>

      {route !== 'annotate' && <Footer version={config?.version} />}
    </div>
  )
}
