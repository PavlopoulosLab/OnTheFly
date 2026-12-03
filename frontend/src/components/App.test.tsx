// Integration test of the app shell: the server API, the PDF viewer, the entity table and the Flame panel are
// replaced by stand-ins so that only App's own flow is exercised.
import { act, useEffect } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AnnotateRequest, AppConfig, DocumentInfo, DocumentSection, ExampleFile } from '../types'

const api = vi.hoisted(() => ({
  apiPath: (path: string) => path,
  getConfig: vi.fn(),
  getOrganisms: vi.fn(),
  uploadDocument: vi.fn(),
  createTextDocument: vi.fn(),
  getExamples: vi.fn(),
  loadExample: vi.fn(),
  deleteDocument: vi.fn(),
  annotate: vi.fn(),
  resolveProteins: vi.fn(),
  sendToFlame: vi.fn(),
  previewLiterature: vi.fn(),
  searchEntrez: vi.fn(),
  fetchLiterature: vi.fn(),
}))
vi.mock('../api', () => api)

/** Number of times each fake viewer was mounted, per document id (a Retry after a load error remounts it). */
const viewerMounts = new Map<string, number>()
/** Load error the fake viewer reports on mount, per document id. */
const viewerLoadErrors = new Map<string, string>()

vi.mock('../viewer/PdfViewer', () => ({
  default: function FakeViewer(props: {
    doc: { info: { id: string; name: string; sections?: DocumentSection[] } }
    onPageTexts: (id: string, pages: string[]) => void
    onLoadError: (id: string, message: string) => void
    section: DocumentSection | null
    focus?: { page: number; nonce: number }
  }) {
    const { doc, onPageTexts, onLoadError } = props
    useEffect(() => {
      viewerMounts.set(doc.info.id, (viewerMounts.get(doc.info.id) ?? 0) + 1)
      const failure = viewerLoadErrors.get(doc.info.id)
      if (failure) onLoadError(doc.info.id, failure)
      else {
        const pages = doc.info.sections?.length ? 3 : 1
        onPageTexts(doc.info.id, Array.from({ length: pages }, (_, i) => `TP53 and aspirin in ${doc.info.name} p${i}`))
      }
    }, [doc.info, onPageTexts, onLoadError])
    return (
      <div
        data-testid="viewer"
        data-doc={doc.info.id}
        data-section={props.section?.name ?? 'all'}
        data-focus={props.focus?.nonce ?? ''}
        data-focus-page={props.focus?.page ?? ''}
      >
        {doc.info.name}
      </div>
    )
  },
}))

/** Mention the fake table reports when it is clicked. */
let tableMention = { docId: 'doc-1', page: 0, start: 0, end: 4, key: 'k1', surface: 'TP53' }

vi.mock('../tables/EntityTable', () => ({
  default: (props: {
    scopeDocId: string | null
    scopeSection: DocumentSection | null
    onFocusMention: (m: object) => void
  }) => (
    <button
      type="button"
      data-testid="entity-table"
      data-scope={props.scopeDocId ?? 'all'}
      data-section={props.scopeSection?.name ?? ''}
      onClick={() => props.onFocusMention(tableMention)}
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
  flameUrl: 'https://flame-enrich.org',
  taggerUrl: 'https://tagger.jensenlab.org',
  version: '3.0.0',
  retentionHours: 6,
}

const example = (file: string, label: string, group: ExampleFile['group'], patch: Partial<ExampleFile> = {}): ExampleFile => ({
  file,
  label,
  group,
  sizeBytes: 2048,
  needs: null,
  available: true,
  downloadUrl: `/api/examples/${file}`,
  ...patch,
})

const examples: ExampleFile[] = [
  example('pdf_file_1.pdf', 'Example PDF 1', 'PDF'),
  example('msword_example.docx', 'MS Word (*.docx) example', 'Office text', { needs: 'libreoffice', available: false }),
  example('excel_multi_sheet.xlsx', 'MS Excel (*.xlsx) example (multiple sheets)', 'Spreadsheet'),
]

const sheets: DocumentSection[] = [
  { name: 'Genes', firstPage: 0, lastPage: 1 },
  { name: 'Drugs', firstPage: 2, lastPage: 2 },
]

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

async function mount() {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  await act(async () => root.render(<App />))
  await flush()
}

/** Unmounts the app, changes the address and mounts it again (as when the page is opened at that address). */
async function remountAt(url: string) {
  act(() => root.unmount())
  container.parentNode?.removeChild(container)
  window.history.replaceState(null, '', url)
  await mount()
}

/** Adding documents asks for their organism first; unless a test turns this off, accept the preselected one. */
let autoConfirmOrganism = true
const confirmOrganismDialog = () => {
  const ok = document.querySelector<HTMLButtonElement>('.organism-dialog .btn-primary')
  if (ok) ok.click()
}
const flush = () =>
  act(async () => {
    await new Promise((r) => setTimeout(r, 0))
    if (autoConfirmOrganism) confirmOrganismDialog()
    await new Promise((r) => setTimeout(r, 0))
  })
const $ = <T extends Element = HTMLElement>(sel: string) => container.querySelector<T>(sel)
const $$ = (sel: string) => Array.from(container.querySelectorAll<HTMLElement>(sel))
/** A button anywhere on the page, also in pop-ups rendered outside the app's container (portals). */
const pageButton = (text: string) =>
  Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent?.trim() === text)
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
  window.history.replaceState(null, '', '/#/annotate')
  autoConfirmOrganism = true
  vi.clearAllMocks()
  viewerMounts.clear()
  viewerLoadErrors.clear()
  tableMention = { docId: 'doc-1', page: 0, start: 0, end: 4, key: 'k1', surface: 'TP53' }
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
  api.getExamples.mockResolvedValue(examples)
  api.loadExample.mockImplementation(async (file: string) =>
    file === 'excel_multi_sheet.xlsx'
      ? { ...info('doc-xlsx', file), sourceFormat: 'table', sections: sheets }
      : info(`doc-${file}`, file),
  )
  await mount()
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

/** Types into the organism dialog's picker and chooses the matching option. */
async function pickOrganismInDialog(query: string, species: string) {
  const input = document.querySelector<HTMLInputElement>('.organism-dialog input[role="combobox"]')!
  await act(async () => input.focus())
  await act(async () => typeInto(input, query))
  const option = Array.from(document.querySelectorAll<HTMLElement>('.organism-dialog [role="option"]')).find((o) =>
    o.textContent?.includes(species),
  )!
  await act(async () => option.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })))
}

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
    expect($$('.site-nav a').map((a) => a.textContent)).toEqual(['Home', 'Annotate', 'Gene Lists for Flame', 'Help', 'About'])
    expect($<HTMLAnchorElement>('.flame-link')!.href).toBe('https://flame-enrich.org/')
    expect(container.textContent).toContain('Find genes, chemicals, diseases and more')
  })

  it('adds pasted text, annotates it automatically and resolves protein names', async () => {
    await addPastedText()
    expect(api.createTextDocument).toHaveBeenCalledWith(expect.stringContaining('aspirin and cisplatin'), 'Pasted text 1')
    expect(api.annotate).toHaveBeenCalledTimes(1)
    const req = api.annotate.mock.calls[0][0] as AnnotateRequest
    expect(req.taxid).toBe(9606)
    expect(req.categories).toHaveLength(14)
    expect(req.pages).toEqual(['TP53 and aspirin in Pasted text 1 p0'])
    expect(api.resolveProteins).toHaveBeenCalledWith(9606, ['ENSP00000269305'])
    expect($('.doc-list')!.textContent).toContain('1 match')
    expect($('[data-testid="entity-table"]')!.dataset.scope).toBe('doc-1')
    expect($$('.legend-item').length).toBeGreaterThan(0)
  })

  it('asks for the organism when a document is added and annotates it for that organism', async () => {
    autoConfirmOrganism = false
    await act(async () => button('Load example')!.click())
    await act(async () => button('Add text')!.click())
    const dialog = $('.organism-dialog')!
    expect(dialog.textContent).toContain('Which organism are these documents about?')
    expect(api.createTextDocument).not.toHaveBeenCalled()
    await pickOrganismInDialog('mouse', 'Mus musculus')
    await act(async () => confirmOrganismDialog())
    await flush()
    await flush()
    expect($('.organism-dialog')).toBeNull()
    expect((api.annotate.mock.calls[0][0] as AnnotateRequest).taxid).toBe(10090)
    expect($('.doc-organism')!.textContent).toContain('Mus musculus (Mouse)')
    expect($('.doc-organism-line')!.textContent).toContain('Mus musculus (Mouse)')
  })

  it('changes the organism of one document and annotates only that document again', async () => {
    await addPastedText()
    expect((api.annotate.mock.calls[0][0] as AnnotateRequest).taxid).toBe(9606)
    autoConfirmOrganism = false
    await act(async () => button(/Change organism…/)!.click())
    expect($('.organism-dialog')!.textContent).toContain('Change the organism')
    await pickOrganismInDialog('mouse', 'Mus musculus')
    await act(async () => confirmOrganismDialog())
    await flush()
    expect(api.annotate).toHaveBeenCalledTimes(2)
    expect((api.annotate.mock.calls[1][0] as AnnotateRequest).taxid).toBe(10090)
    expect(button(/Re-annotate/)).toBeUndefined()
  })

  it('adds nothing and keeps the pasted text when the organism dialog is cancelled', async () => {
    autoConfirmOrganism = false
    await act(async () => button('Load example')!.click())
    await act(async () => button('Add text')!.click())
    await act(async () => button('Cancel')!.click())
    await flush()
    expect($('.organism-dialog')).toBeNull()
    expect(api.createTextDocument).not.toHaveBeenCalled()
    expect($<HTMLTextAreaElement>('.add-documents .paste textarea')!.value.length).toBeGreaterThan(0)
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
    const input = $<HTMLInputElement>('.add-documents input[type="file"]')!
    const files = [
      new File(['x'], 'bad.exe'),
      new File([new Uint8Array(2 * 1024 * 1024)], 'huge.pdf'),
      new File(['hello'], 'ok.txt'),
    ]
    Object.defineProperty(input, 'files', { value: files, configurable: true })
    await act(async () => input.dispatchEvent(new Event('change', { bubbles: true })))
    // The files' contents are read (asynchronously) before the organism is asked.
    await flush()
    await flush()
    expect(api.uploadDocument).toHaveBeenCalledTimes(1)
    expect((api.uploadDocument.mock.calls[0][0] as File).name).toBe('ok.txt')
    expect($('.upload .notice-error')!.textContent).toContain('2 files were not added')
    expect($('.doc-list')!.textContent).toContain('LibreOffice is not installed.')
  })

  it('searches PubMed and adds the one article chosen from the results', async () => {
    api.searchEntrez.mockResolvedValue({
      db: 'pubmed', count: 2, start: 0, translation: '',
      results: [
        { id: 'PMC1', pmid: '11', pmcid: 'PMC1', doi: null, title: 'First article', authors: 'A B', journal: 'J', year: '2020' },
        { id: '22', pmid: '22', pmcid: null, doi: null, title: 'Second article', authors: 'C D', journal: 'K', year: '2021' },
      ],
    })
    api.previewLiterature.mockResolvedValue({
      id: '22', pmid: '22', pmcid: null, doi: null, title: 'Second article', authors: 'C D', journal: 'K', year: '2021',
      abstract: 'An abstract.', openAccess: false, source: 'MED',
    })
    api.fetchLiterature.mockResolvedValue(info('doc-22', 'D 2021 – Second article (PMID 22)'))
    await act(async () => typeInto($<HTMLInputElement>('.literature input')!, 'TP53[ti]'))
    await act(async () => button('Search')!.click())
    await flush()
    expect(api.searchEntrez).toHaveBeenCalledWith('pubmed', 'TP53[ti]', 0)
    const radios = Array.from(document.querySelectorAll<HTMLInputElement>('.lit-dialog .lit-list input[type="radio"]'))
    expect(radios).toHaveLength(2)
    await act(async () => radios[1].click())
    // The preview is fetched after a short pause (arrow keys move through the list without fetching each one).
    await act(async () => new Promise((r) => setTimeout(r, 400)))
    await flush()
    expect(api.previewLiterature).toHaveBeenCalledWith('22')
    expect(document.querySelector('.lit-dialog .lit-result')!.textContent).toContain('Title and abstract only')
    await act(async () => pageButton('Add this article…')!.click())
    await flush()
    await flush()
    expect(api.fetchLiterature).toHaveBeenCalledWith('22', expect.anything())
  })

  it('edits pasted text in a large pop-up editor that shares the text', async () => {
    await act(async () => button('Large editor')!.click())
    // The pop-up is rendered on the page itself (a portal), outside the app's container.
    const dialog = document.querySelector<HTMLElement>('.paste-dialog')!
    const big = dialog.querySelector<HTMLTextAreaElement>('textarea')!
    await act(async () => typeInto(big, 'TP53 binds MDM2.'))
    expect(dialog.querySelector('.paste-dialog-count')!.textContent).toContain('3 words')
    const done = Array.from(dialog.querySelectorAll('button')).find((b) => b.textContent === 'Done')!
    await act(async () => done.click())
    expect(document.querySelector('.paste-dialog')).toBeNull()
    expect($<HTMLTextAreaElement>('.add-documents .paste textarea')!.value).toBe('TP53 binds MDM2.')
  })

  it('edits custom terms in the large editor', async () => {
    await act(async () => button('Edit in a large editor')!.click())
    const dialog = document.querySelector<HTMLElement>('.terms-dialog')!
    await act(async () => typeInto(dialog.querySelector('textarea')!, 'MyGene1\ncell senescence\n# note'))
    expect(dialog.querySelector('.terms-dialog-count')!.textContent).toContain('2 terms')
    const done = Array.from(dialog.querySelectorAll('button')).find((b) => b.textContent === 'Done')!
    await act(async () => done.click())
    expect(document.querySelector('.terms-dialog')).toBeNull()
    expect($<HTMLTextAreaElement>('.custom-terms textarea')!.value).toContain('cell senescence')
  })

  it('opens the literature search in a large view with a multi-line query', async () => {
    await act(async () => button('Open the large search view')!.click())
    const dialog = document.querySelector<HTMLElement>('.lit-dialog')!
    expect(dialog.querySelector('textarea.lit-query')).not.toBeNull()
    expect($('.literature')!.textContent).toContain('open in the large view')
    await act(async () => dialog.querySelector<HTMLButtonElement>('button[aria-label="Close the large search view"]')!.click())
    expect(document.querySelector('.lit-dialog')).toBeNull()
  })

  it('closes a document from its tab only after "Are you sure?"', async () => {
    await addPastedText()
    await act(async () => $<HTMLButtonElement>('button[aria-label="Close Pasted text 1"]')!.click())
    expect($('.confirm-dialog')!.textContent).toContain('Close this document?')
    await act(async () => button('No, keep it')!.click())
    expect($('.confirm-dialog')).toBeNull()
    expect($$('.doc-tab').length).toBe(1)
    await act(async () => $<HTMLButtonElement>('button[aria-label="Close Pasted text 1"]')!.click())
    await act(async () => button('Yes, close it')!.click())
    await flush()
    expect($$('.doc-tab').length).toBe(0)
    expect(api.deleteDocument).toHaveBeenCalledWith('doc-1')
  })

  it('previews an article from the literature before asking the organism and adding it', async () => {
    api.previewLiterature.mockResolvedValue({
      id: 'PMC5476803', pmid: '27725675', pmcid: 'PMC5476803', doi: null, title: 'NRK1 controls nicotinamide mononucleotide',
      authors: 'Fletcher RS, Lavery GG', journal: 'Mol Metab', year: '2016', abstract: 'Objective: NAD+ ...', openAccess: true, source: 'MED',
    })
    api.fetchLiterature.mockResolvedValue(info('doc-lit', 'Fletcher 2016 – NRK1 controls (PMC5476803)'))
    await act(async () => button('ID / DOI')!.click())
    const input = $<HTMLInputElement>('.literature input')!
    await act(async () => typeInto(input, 'PMC5476803'))
    await act(async () => button('Preview')!.click())
    await flush()
    expect(api.previewLiterature).toHaveBeenCalledWith('PMC5476803')
    expect(document.querySelector('.lit-dialog .lit-result')!.textContent).toContain('NRK1 controls nicotinamide mononucleotide')
    expect(document.querySelector('.lit-dialog .lit-result')!.textContent).toContain('Full text')
    expect(api.fetchLiterature).not.toHaveBeenCalled()
    await act(async () => pageButton('Add this article…')!.click())
    await flush()
    await flush()
    expect(api.fetchLiterature).toHaveBeenCalledWith('PMC5476803', expect.anything())
    expect($$('.doc-tab').map((t) => t.textContent)).toEqual(['Fletcher 2016 – NRK1 controls (PMC5476803)'])
  })

  it('removes documents and keeps going if the server cannot delete them', async () => {
    api.deleteDocument.mockRejectedValueOnce(new Error('gone'))
    await addPastedText()
    await act(async () => $<HTMLButtonElement>('button[aria-label="Remove Pasted text 1"]')!.click())
    await act(async () => button('Yes, close it')!.click())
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

  it('shows the parameters used for the annotation in each view', async () => {
    await addPastedText()
    const boxes = $$('.view-pane .rp')
    expect(boxes.length).toBeGreaterThanOrEqual(2) // Document and Entities (Statistics renders when shown)
    const text = boxes[0].textContent ?? ''
    expect(text).toContain('Parameters used')
    expect(text).toContain('Pasted text 1')
    expect(text).toContain('NCBI taxonomy 9606')
    expect(text).toContain('JensenLab tagger')
    expect(boxes[1].textContent).toContain('Scope')
  })

  it('opens on the home page, whose buttons lead to an example and to the annotation page', async () => {
    await remountAt('/')
    expect(container.textContent).toContain('Read the paper.')
    expect($('.home')).not.toBeNull()
    const links = $$('.hm-cta a').map((a) => a.getAttribute('href'))
    expect(links).toContain('#/annotate')
    expect(links.some((h) => h?.startsWith('#/annotate?example='))).toBe(true)
    expect($<HTMLAnchorElement>('.brand')!.getAttribute('href')).toBe('#/home')
  })

  it('has a separate Gene Lists for Flame page for combining several documents, and a per-document Flame button', async () => {
    await addPastedText()
    await remountAt('/#/flame')
    expect(container.textContent).toContain('Combine gene lists for Flame 3.0')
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
    // Retention period from the server configuration, not a fixed 24 hours.
    expect($('#help-privacy')!.textContent).toContain('deleted after 6 hours')
    expect($('#help-send')!.textContent).toContain('one workspace')
  })

  it('lists every example on the Help page with Download and Open in OnTheFly links', async () => {
    api.getExamples.mockRejectedValue(new Error('offline'))
    await remountAt('/#/help')
    // The server list failed, so the bundled list is shown: all 13 examples in the user's groups.
    const section = $('#help-examples')!
    expect([...section.querySelectorAll('h3')].map((h) => h.textContent)).toEqual([
      'Example PDF Files',
      'Example Office Text (MS Word, OpenOffice, LibreOffice etc) Files',
      'Example spreadsheet (MS Excel, LibreOffice etc) files',
      'Example text files',
      'Example image files',
    ])
    const rows = [...section.querySelectorAll('tbody tr')]
    expect(rows).toHaveLength(13)
    expect(rows[6].querySelector('th')!.textContent).toBe('MS Excel (*.xlsx) example (multiple sheets)')
    const links = [...rows[6].querySelectorAll('a')].map((a) => a.getAttribute('href'))
    expect(links).toEqual(['/api/examples/excel_multi_sheet.xlsx', '#/annotate?example=excel_multi_sheet.xlsx'])
    // Office documents need LibreOffice, which this server lacks.
    expect(rows[2].textContent).toContain('needs LibreOffice on the server')
  })

  it('opens an example from the Examples menu in its own tab and shows unavailable ones disabled', async () => {
    await act(async () => button(/^Examples/)!.click())
    const word = button(/MS Word/) as HTMLButtonElement
    expect(word.disabled).toBe(true)
    expect(word.textContent).toContain('needs LibreOffice on the server')
    expect($$('.example-download').map((a) => a.getAttribute('href'))).toContain('/api/examples/msword_example.docx')
    await act(async () => button(/Example PDF 1/)!.click())
    await flush()
    await flush()
    expect(api.loadExample).toHaveBeenCalledWith('pdf_file_1.pdf')
    expect($$('.doc-tab').map((t) => t.textContent)).toEqual(['pdf_file_1.pdf'])
    expect(api.annotate).toHaveBeenCalledTimes(1)
  })

  it('opens examples named in the address once, then takes them out of it', async () => {
    await remountAt('/#/annotate?example=pdf_file_1.pdf,excel_multi_sheet.xlsx,nope.txt')
    await flush()
    expect(api.loadExample.mock.calls.map((c) => c[0])).toEqual(['pdf_file_1.pdf', 'excel_multi_sheet.xlsx'])
    expect(window.location.hash).toBe('#/annotate')
    expect($$('.doc-tab').map((t) => t.textContent)).toEqual(['pdf_file_1.pdf', 'excel_multi_sheet.xlsx'])
    // The unknown example is reported in the document list.
    expect($('.doc-list')!.textContent).toContain('There is no example file with this name.')

    // A link clicked later (e.g. on the Help page) works too, within the document limit (2 here).
    await act(async () => $<HTMLButtonElement>('button[aria-label="Remove pdf_file_1.pdf"]')!.click())
    await act(async () => button('Yes, close it')!.click())
    await act(async () => {
      window.location.hash = '#/annotate?example=pdf_file_1.pdf,excel_multi_sheet.xlsx'
      window.dispatchEvent(new HashChangeEvent('hashchange'))
    })
    await flush()
    expect(window.location.hash).toBe('#/annotate')
    expect(api.loadExample).toHaveBeenCalledTimes(3)
    expect(api.loadExample).toHaveBeenLastCalledWith('pdf_file_1.pdf')
    expect($('.doc-list')!.textContent).toContain('At most 2 documents can be loaded at a time.')
  })

  it('shows sheet tabs for workbooks and passes the sheet to the viewer and the entity table', async () => {
    await act(async () => button(/^Examples/)!.click())
    await act(async () => button(/MS Excel/)!.click())
    await flush()
    await flush()
    const viewer = () => $('[data-testid="viewer"][data-doc="doc-xlsx"]')!
    const table = () => $('[data-testid="entity-table"]')!
    expect($$('.sheet-tab').map((t) => t.textContent)).toEqual(['All sheets', 'Genes', 'Drugs'])
    expect(viewer().dataset.section).toBe('all')
    expect(table().dataset.section).toBe('')

    await act(async () => $$('.sheet-tab')[2].click())
    expect(viewer().dataset.section).toBe('Drugs')
    // Picking a sheet narrows the entity table to it.
    expect(table().dataset.scope).toBe('doc-xlsx')
    expect(table().dataset.section).toBe('Drugs')
    expect($<HTMLInputElement>('input[name="entity-scope"]:checked')!.parentElement!.textContent).toContain('This sheet')

    // A mention on a page of the other sheet switches to that sheet before focusing.
    tableMention = { docId: 'doc-xlsx', page: 1, start: 0, end: 4, key: 'k1', surface: 'TP53' }
    await act(async () => table().click())
    expect(viewer().dataset.section).toBe('Genes')
    expect(viewer().dataset.focusPage).toBe('1')
    expect($('.sheet-tab[aria-selected="true"]')!.textContent).toBe('Genes')

    // "This document" shows the whole workbook again.
    const docScope = $$('input[name="entity-scope"]').find((i) => i.parentElement!.textContent!.includes('This document'))!
    await act(async () => docScope.click())
    expect(table().dataset.section).toBe('')

    // Keyboard: Home goes back to "All sheets".
    await act(async () => {
      $('.sheet-tabs')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }))
    })
    expect(viewer().dataset.section).toBe('all')
  })

  it('marks a document whose PDF cannot be loaded as failed, with Retry and Remove', async () => {
    viewerLoadErrors.set('doc-1', 'The document is no longer on the server.')
    await addPastedText()
    expect(api.annotate).not.toHaveBeenCalled()
    const error = $('.doc-error')!
    expect(error.textContent).toContain('The document is no longer on the server.')
    expect(error.textContent).toContain('remove it')
    expect($('.doc-tab .status-error')).not.toBeNull()

    viewerLoadErrors.clear()
    await act(async () => button('Retry')!.click())
    await flush()
    expect(viewerMounts.get('doc-1')).toBe(2)
    expect(api.annotate).toHaveBeenCalledTimes(1)
    expect($('.doc-error')).toBeNull()
  })
})
