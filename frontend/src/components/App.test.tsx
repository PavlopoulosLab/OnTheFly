// Integration test of the app shell: the server API, the PDF viewer, the entity table and the Flame panel are
// replaced by stand-ins so that only App's own flow is exercised.
import { act, useEffect } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AnnotateRequest, AppConfig, DocumentInfo } from '../types'

const api = vi.hoisted(() => ({
  getConfig: vi.fn(),
  getOrganisms: vi.fn(),
  uploadDocument: vi.fn(),
  createTextDocument: vi.fn(),
  deleteDocument: vi.fn(),
  annotate: vi.fn(),
  resolveProteins: vi.fn(),
  sendToFlame: vi.fn(),
}))
vi.mock('../api', () => api)

vi.mock('../viewer/PdfViewer', () => ({
  default: function FakeViewer(props: {
    doc: { info: { id: string; name: string } }
    onPageTexts: (id: string, pages: string[]) => void
    focus?: { nonce: number }
  }) {
    const { doc, onPageTexts } = props
    useEffect(() => onPageTexts(doc.info.id, [`TP53 and aspirin in ${doc.info.name}`]), [doc.info.id, doc.info.name, onPageTexts])
    return <div data-testid="viewer" data-focus={props.focus?.nonce ?? ''}>{doc.info.name}</div>
  },
}))
vi.mock('../tables/EntityTable', () => ({
  default: (props: { scopeDocId: string | null; onFocusMention: (m: object) => void }) => (
    <button
      type="button"
      data-testid="entity-table"
      data-scope={props.scopeDocId ?? 'all'}
      onClick={() => props.onFocusMention({ docId: 'doc-1', page: 0, start: 0, end: 4, key: 'k1', surface: 'TP53' })}
    >
      table
    </button>
  ),
}))
vi.mock('../flame/SendToFlame', () => ({ default: () => <div data-testid="flame" /> }))

import App from '../App'

const config: AppConfig = {
  maxFileMB: 1,
  maxFiles: 2,
  acceptedExtensions: ['.pdf', '.txt'],
  converters: { libreoffice: false, ocr: false, ghostscript: false },
  flameUrl: 'https://flame-enricher.org',
  taggerUrl: 'https://tagger.jensenlab.org',
  version: '3.0.0',
}

const info = (id: string, name: string): DocumentInfo => ({
  id,
  name,
  pdfUrl: `/api/documents/${id}/pdf`,
  sizeBytes: 1234,
  sourceFormat: 'text',
  warnings: [],
})

let container: HTMLDivElement
let root: Root

const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)) })
const $ = <T extends Element = HTMLElement>(sel: string) => container.querySelector<T>(sel)
const $$ = (sel: string) => Array.from(container.querySelectorAll<HTMLElement>(sel))
const button = (text: string | RegExp) =>
  $$('button').find((b) => (typeof text === 'string' ? b.textContent?.trim() === text : text.test(b.textContent ?? '')))

/** Sets a React-controlled input's value the way a user would. */
function typeInto(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value)
  el.dispatchEvent(new Event('input', { bubbles: true }))
}

beforeEach(async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  // Not implemented by jsdom.
  Element.prototype.scrollIntoView = vi.fn()
  window.scrollTo = vi.fn() as typeof window.scrollTo
  window.location.hash = ''
  vi.clearAllMocks()
  api.getConfig.mockResolvedValue(config)
  api.getOrganisms.mockResolvedValue([
    { taxid: 9606, species: 'Homo sapiens', common: 'Human', inFlame: true },
    { taxid: 10090, species: 'Mus musculus', common: 'Mouse', inFlame: true },
    { taxid: 13037, species: 'Danaus plexippus', common: 'Danaus plexippus', inFlame: false },
  ])
  api.createTextDocument.mockImplementation(async (_text: string, name: string) => info('doc-1', name))
  api.deleteDocument.mockResolvedValue(undefined)
  api.annotate.mockImplementation(async (req: AnnotateRequest) => ({
    pages: req.pages.map(() => ({ matches: [{ start: 0, end: 4, key: 'k1' }] })),
    entities: { k1: [{ type: req.taxid, id: 'ENSP00000269305' }] },
    warnings: [],
  }))
  api.resolveProteins.mockResolvedValue({ proteins: {} })

  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  await act(async () => root.render(<App />))
  await flush()
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

async function addPastedText() {
  await act(async () => button('Load example')!.click())
  await act(async () => button('Add text')!.click())
  await flush()
  await flush()
}

describe('App', () => {
  it('shows the header with the logo, navigation and Flame link', () => {
    const logo = $<HTMLImageElement>('.brand-logo')!
    expect(logo.getAttribute('src')).toMatch(/logo\.svg$/)
    expect(logo.alt).toBe('OnTheFly')
    expect($$('.site-nav a').map((a) => a.textContent)).toEqual(['Annotate', 'Help', 'About'])
    expect($<HTMLAnchorElement>('.flame-link')!.href).toBe('https://flame-enricher.org/')
    expect(container.textContent).toContain('Find genes, chemicals, diseases and more')
  })

  it('adds pasted text, annotates it automatically and resolves protein names', async () => {
    await addPastedText()
    expect(api.createTextDocument).toHaveBeenCalledWith(expect.stringContaining('aspirin and cisplatin'), 'Pasted text 1')
    expect(api.annotate).toHaveBeenCalledTimes(1)
    const req = api.annotate.mock.calls[0][0] as AnnotateRequest
    expect(req.taxid).toBe(9606)
    expect(req.categories).toHaveLength(14)
    expect(req.pages).toEqual(['TP53 and aspirin in Pasted text 1'])
    expect(api.resolveProteins).toHaveBeenCalledWith(9606, ['ENSP00000269305'])
    expect($('.doc-list')!.textContent).toContain('1 match')
    expect($('[data-testid="entity-table"]')!.dataset.scope).toBe('doc-1')
    expect($$('.legend-item').length).toBeGreaterThan(0)
  })

  it('offers re-annotation after the organism changes', async () => {
    await addPastedText()
    const input = $<HTMLInputElement>('input[role="combobox"]')!
    await act(async () => input.focus())
    await act(async () => typeInto(input, 'mouse'))
    const option = $$('[role="option"]').find((o) => o.textContent?.includes('Mus musculus'))!
    await act(async () => option.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })))
    const reannotate = button(/Re-annotate 1 document/)!
    expect(reannotate).toBeTruthy()
    await act(async () => reannotate.click())
    await flush()
    expect(api.annotate).toHaveBeenCalledTimes(2)
    expect((api.annotate.mock.calls[1][0] as AnnotateRequest).taxid).toBe(10090)
    expect(button(/Re-annotate/)).toBeUndefined()
  })

  it('flags organisms that Flame does not support', async () => {
    const input = $<HTMLInputElement>('input[role="combobox"]')!
    await act(async () => input.focus())
    await act(async () => typeInto(input, 'danaus'))
    const option = $$('[role="option"]')[0]
    expect(option.textContent).toContain('not in Flame')
    await act(async () => option.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })))
    expect(container.textContent).toContain('Flame 3.0 does not support this organism')
  })

  it('shows annotation errors with a working Retry', async () => {
    api.annotate.mockRejectedValueOnce(new Error('The tagger is not responding.'))
    await addPastedText()
    expect($('.doc-error')!.textContent).toContain('The tagger is not responding.')
    await act(async () => button('Retry')!.click())
    await flush()
    expect(api.annotate).toHaveBeenCalledTimes(2)
    expect($('.doc-error')).toBeNull()
  })

  it('validates files before uploading and reports server errors per file', async () => {
    api.uploadDocument.mockRejectedValueOnce(new Error('LibreOffice is not installed.'))
    const input = $<HTMLInputElement>('input[type="file"]')!
    const files = [
      new File(['x'], 'bad.exe'),
      new File([new Uint8Array(2 * 1024 * 1024)], 'huge.pdf'),
      new File(['hello'], 'ok.txt'),
    ]
    Object.defineProperty(input, 'files', { value: files, configurable: true })
    await act(async () => input.dispatchEvent(new Event('change', { bubbles: true })))
    await flush()
    expect(api.uploadDocument).toHaveBeenCalledTimes(1)
    expect((api.uploadDocument.mock.calls[0][0] as File).name).toBe('ok.txt')
    expect($('.upload .notice-error')!.textContent).toContain('2 files were not added')
    expect($('.doc-list')!.textContent).toContain('LibreOffice is not installed.')
  })

  it('removes documents and keeps going if the server cannot delete them', async () => {
    api.deleteDocument.mockRejectedValueOnce(new Error('gone'))
    await addPastedText()
    await act(async () => $<HTMLButtonElement>('button[aria-label="Remove Pasted text 1"]')!.click())
    await flush()
    expect(api.deleteDocument).toHaveBeenCalledWith('doc-1')
    expect($('[data-testid="viewer"]')).toBeNull()
    expect(container.textContent).toContain('No documents yet')
  })

  it('passes a focus request to the viewer when a mention is clicked in the table', async () => {
    await addPastedText()
    expect($('[data-testid="viewer"]')!.dataset.focus).toBe('')
    await act(async () => $<HTMLButtonElement>('[data-testid="entity-table"]')!.click())
    expect($('[data-testid="viewer"]')!.dataset.focus).not.toBe('')
  })

  it('routes to the Help page, which credits Flame 3.0 with the functional enrichment', async () => {
    await act(async () => {
      window.location.hash = '#/help'
      window.dispatchEvent(new HashChangeEvent('hashchange'))
    })
    const flame = $('#help-flame')!
    expect(flame.querySelector('h2')!.textContent).toBe('Functional enrichment with Flame 3.0')
    expect(flame.querySelector<HTMLImageElement>('img')!.getAttribute('src')).toMatch(/flame-logo\.png$/)
    expect(flame.textContent).toContain('takes care of the functional enrichment analysis')
    expect($('.site-nav a[aria-current="page"]')!.textContent).toBe('Help')
    expect($('.workspace')!.hidden).toBe(true)
  })
})
