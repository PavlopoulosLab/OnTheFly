import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, sendToFlame } from '../api'
import { MT_CO2, PTGS2, TP53, makeDoc } from '../tables/testDocs'
import type { AppConfig, LoadedDocument, Organism } from '../types'
import { refKey } from '../types'
import SendToFlame from './SendToFlame'

vi.mock('../api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../api')>()),
  sendToFlame: vi.fn(),
}))
const sendMock = vi.mocked(sendToFlame)

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const config = { flameUrl: 'https://flame-enrich.org' } as AppConfig
const organisms: Organism[] = [
  { taxid: 9606, species: 'Homo sapiens', common: 'human', inFlame: true },
  { taxid: 10090, species: 'Mus musculus', common: 'house mouse', inFlame: true },
  { taxid: 4932, species: 'Saccharomyces cerevisiae', common: 'baker’s yeast', inFlame: false },
]
const MOUSE_TRP53 = { type: 10090, id: 'ENSMUSP00000104298' }
const YEAST_RAD51 = { type: 4932, id: 'YER095W' }

const a = makeDoc('a', ['TP53 COX-2'], { TP53: 'p', 'COX-2': 'amb' }, { p: [TP53], amb: [PTGS2, MT_CO2] }, { name: 'one.pdf' })
const b = makeDoc('b', ['TP53'], { TP53: 'p' }, { p: [TP53] }, { name: 'two.pdf' })
const mouse = makeDoc('m', ['Trp53'], { Trp53: 'k' }, { k: [MOUSE_TRP53] }, { name: 'mouse.pdf', taxid: 10090 })
const yeast = makeDoc('y', ['RAD51'], { RAD51: 'k' }, { k: [YEAST_RAD51] }, { name: 'yeast.pdf', taxid: 4932 })
const custom = makeDoc('c', ['geneX'], { geneX: 'k' }, { k: [{ type: 123456, id: 'GX1' }] }, { name: 'custom.pdf', taxid: 123456 })
const bookBase = makeDoc('w', ['TP53', 'PTGS2', 'nothing'], { TP53: 'p', PTGS2: 'x' }, { p: [TP53], x: [PTGS2] }, { name: 'book.xlsx' })
const book: LoadedDocument = {
  ...bookBase,
  info: {
    ...bookBase.info,
    sections: [
      { name: 'Up', firstPage: 0, lastPage: 0 },
      { name: 'Down', firstPage: 1, lastPage: 1 },
      { name: 'Empty', firstPage: 2, lastPage: 2 },
    ],
  },
}

let container: HTMLDivElement
let root: Root
beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  sendMock.mockReset()
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.restoreAllMocks()
})

const sendButton = () => container.querySelector<HTMLButtonElement>('.fl-send')!
const box = (id: string) => container.querySelector<HTMLInputElement>(`input[data-target="${id}"]`)!
const workbookBox = (id: string) => container.querySelector<HTMLInputElement>(`input[data-workbook="${id}"]`)!
const button = (text: string) => [...container.querySelectorAll<HTMLButtonElement>('button')].find((x) => x.textContent === text)!
const flush = () => act(async () => {})
/** Radio buttons: list mode (perTarget / merged) and gene source (selected / recognised). */
const radio = (name: 'fl-mode' | 'fl-source', i: number) => container.querySelectorAll<HTMLInputElement>(`input[name=${name}]`)[i]
const notice = () => container.querySelector('.fl-notice')?.textContent ?? ''
const render = (docs: LoadedDocument[], selected: Set<string>, orgs = organisms) =>
  act(() => root.render(<SendToFlame docs={docs} selected={selected} proteinInfo={{}} organisms={orgs} config={config} />))
const fakeTab = () => ({ closed: false, opener: {}, location: { href: '' }, close: vi.fn(), document: document.implementation.createHTMLDocument() })

describe('SendToFlame', () => {
  it('shows the small Flame logo and explains that Flame does the enrichment', () => {
    render([a], new Set())
    expect(container.querySelector('img.fl-logo')!.getAttribute('src')).toBe('/flame-logo-small.png')
    expect(container.querySelector('img.fl-send-icon')!.getAttribute('src')).toBe('/flame-logo-small.png')
    expect(container.textContent).toContain('Flame 3.0')
    expect(container.textContent).toContain('performs the functional enrichment')
  })

  it('sends all recognised genes when nothing is selected, and explains the "selected" choice', async () => {
    vi.spyOn(window, 'open').mockReturnValue(null)
    sendMock.mockResolvedValue({ url: 'https://flame-enrich.org/w/x', workspace: 'x', lists: [] })
    render([a, b], new Set())
    expect(radio('fl-source', 1).checked).toBe(true) // all recognised genes
    expect(box('a').checked && box('b').checked).toBe(true)
    expect(sendButton().disabled).toBe(false)
    act(() => sendButton().click())
    await flush()
    // Only unambiguous genes: COX-2 (two candidates) is left out.
    expect(sendMock.mock.calls[0][0].lists).toEqual([
      { name: 'one.pdf', genes: [TP53.id] },
      { name: 'two.pdf', genes: [TP53.id] },
    ])

    act(() => radio('fl-source', 0).click()) // selected genes, but none is selected
    expect(sendButton().disabled).toBe(true)
    expect(container.querySelector('.fl-reason')!.textContent).toContain('Select genes/proteins')
    act(() => box('a').click())
    expect(notice()).toContain('No genes are selected yet')
    act(() => container.querySelector<HTMLButtonElement>('.fl-notice-close')!.click())
    expect(container.querySelector('.fl-notice')).toBeNull()
  })

  it('lists every document with its selected-gene count and disables those without selected genes', () => {
    render([a, b, book], new Set([refKey(MT_CO2)]))
    expect(box('a').checked).toBe(true)
    expect(box('a').disabled).toBe(false)
    expect(box('a').closest('li')!.textContent).toContain('1 gene')
    expect(box('b').getAttribute('aria-disabled')).toBe('true')
    expect(box('b').checked).toBe(false)
    expect(box('b').closest('li')!.textContent).toContain('0 genes')
    expect(workbookBox('w').getAttribute('aria-disabled')).toBe('true')
    // Ticking a document without selected genes explains why instead of doing nothing.
    act(() => box('b').click())
    expect(box('b').checked).toBe(false)
    expect(notice()).toContain('“two.pdf” contains none of the genes you selected')
    expect(notice()).toContain('All recognised genes')
  })

  it('sends one list per ticked document in ONE call and opens the workspace in the pre-opened tab', async () => {
    const tab = fakeTab()
    const open = vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window)
    sendMock.mockResolvedValue({ url: 'https://flame-enrich.org/w/abc', workspace: 'abc', lists: [{ name: 'one.pdf', size: 2 }] })
    render([a, b], new Set([refKey(TP53), refKey(MT_CO2)]))
    expect(sendButton().textContent).toContain('Send 2 lists to Flame')

    act(() => sendButton().click())
    expect(open).toHaveBeenCalledTimes(1) // synchronously, inside the click
    await flush()
    expect(sendMock).toHaveBeenCalledTimes(1)
    expect(sendMock).toHaveBeenCalledWith({
      organism: 9606,
      lists: [
        { name: 'one.pdf', genes: [TP53.id, MT_CO2.id] },
        { name: 'two.pdf', genes: [TP53.id] },
      ],
    })
    expect(tab.location.href).toBe('https://flame-enrich.org/w/abc')
    expect(tab.opener).toBeNull()
    expect(container.querySelector('.fl-result a')!.getAttribute('href')).toBe('https://flame-enrich.org/w/abc')
  })

  it('makes one target per sheet; the workbook checkbox toggles its sheets', async () => {
    vi.spyOn(window, 'open').mockReturnValue(null)
    sendMock.mockResolvedValue({ url: 'https://flame-enrich.org/w/x', workspace: 'x', lists: [] })
    render([book, b], new Set([refKey(TP53), refKey(PTGS2)]))
    expect(box('w#0').getAttribute('aria-label')).toBe('book.xlsx › Up')
    expect(box('w#2').getAttribute('aria-disabled')).toBe('true') // the empty sheet
    expect(workbookBox('w').checked).toBe(true)

    act(() => box('w#0').click())
    expect(workbookBox('w').checked).toBe(false)
    expect(workbookBox('w').indeterminate).toBe(true)

    act(() => workbookBox('w').click()) // partly ticked → tick all sheets
    expect(box('w#0').checked).toBe(true)
    expect(box('w#1').checked).toBe(true)
    act(() => workbookBox('w').click()) // all ticked → untick all sheets
    expect(box('w#0').checked).toBe(false)
    expect(box('w#1').checked).toBe(false)
    act(() => workbookBox('w').click())

    expect(sendButton().textContent).toContain('Send 3 lists to Flame')
    act(() => sendButton().click())
    await flush()
    expect(sendMock.mock.calls[0][0].lists).toEqual([
      { name: 'book.xlsx › Up', genes: [TP53.id] },
      { name: 'book.xlsx › Down', genes: [PTGS2.id] },
      { name: 'two.pdf', genes: [TP53.id] },
    ])
  })

  it('selects all / none and sends one merged list when chosen', async () => {
    vi.spyOn(window, 'open').mockReturnValue(null)
    sendMock.mockResolvedValue({ url: 'https://flame-enrich.org/w/x', workspace: 'x', lists: [] })
    render([a, b], new Set([refKey(TP53), refKey(PTGS2)]))
    act(() => button('Select none').click())
    expect(box('a').checked).toBe(false)
    expect(sendButton().disabled).toBe(true)
    expect(container.querySelector('.fl-reason')!.textContent).toContain('Tick at least one')
    act(() => button('Select all').click())
    expect(box('a').checked && box('b').checked).toBe(true)

    act(() => radio('fl-mode', 1).click())
    expect(sendButton().textContent).toContain('Send merged list')
    act(() => sendButton().click())
    await flush()
    expect(sendMock).toHaveBeenCalledTimes(1)
    expect(sendMock.mock.calls[0][0].lists).toEqual([{ name: 'OnTheFly selection', genes: [TP53.id, PTGS2.id] }])
  })

  it('clears the previous result when the ticked documents or the mode change', async () => {
    vi.spyOn(window, 'open').mockReturnValue(null)
    sendMock.mockResolvedValue({ url: 'https://flame-enrich.org/w/x', workspace: 'x', lists: [] })
    const selected = new Set([refKey(TP53)])
    render([a, b], selected)
    act(() => sendButton().click())
    await flush()
    expect(container.querySelector('.fl-result')).not.toBeNull()
    act(() => box('b').click())
    expect(container.querySelector('.fl-result')).toBeNull()

    act(() => sendButton().click())
    await flush()
    expect(container.querySelector('.fl-result')).not.toBeNull()
    act(() => radio('fl-mode', 1).click())
    expect(container.querySelector('.fl-result')).toBeNull()

    act(() => sendButton().click())
    await flush()
    render([a, b], new Set([refKey(TP53), refKey(PTGS2)]))
    expect(container.querySelector('.fl-result')).toBeNull()
  })

  it('closes the tab and shows the server message on error', async () => {
    const tab = fakeTab()
    vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window)
    sendMock.mockRejectedValue(new ApiError(502, 'Flame is unreachable.'))
    render([a], new Set([refKey(TP53)]))
    act(() => sendButton().click())
    await flush()
    expect(tab.close).toHaveBeenCalled()
    expect(container.querySelector('[role=alert]')!.textContent).toBe('Flame is unreachable.')
  })

  it('groups documents by organism and refuses to send mixed organisms', () => {
    render([a, mouse], new Set([refKey(TP53), refKey(MOUSE_TRP53)]))
    expect(container.textContent).toContain('annotated with different organisms')
    expect(container.querySelectorAll('.fl-group')).toHaveLength(2)
    // Only one organism is ticked by default.
    expect(box('a').checked).toBe(true)
    expect(box('m').checked).toBe(false)
    expect(sendButton().disabled).toBe(false)

    act(() => box('m').click())
    expect(sendButton().disabled).toBe(true)
    expect(container.querySelector('.fl-warn')!.textContent).toContain('Flame analyses one organism at a time')

    act(() => [...container.querySelectorAll<HTMLButtonElement>('.fl-group button')][1].click()) // Select only mouse
    expect(box('a').checked).toBe(false)
    expect(box('m').checked).toBe(true)
    expect(sendButton().disabled).toBe(false)
    expect(container.textContent).toContain('1 other selected gene is not in the ticked documents/sheets')
  })

  it('disables sending for organisms Flame does not support and for custom taxids, with the reason', () => {
    render([yeast], new Set([refKey(YEAST_RAD51)]))
    expect(sendButton().disabled).toBe(true)
    expect(container.querySelector('.fl-warn')!.textContent).toContain('Flame 3.0 does not support Saccharomyces cerevisiae')

    render([custom], new Set([refKey({ type: 123456, id: 'GX1' })]))
    expect(sendButton().disabled).toBe(true)
    expect(container.querySelector('.fl-warn')!.textContent).toContain('custom organism (taxid 123456)')
  })

  it('shows an UpSet plot whose columns become lists to send', async () => {
    vi.spyOn(window, 'open').mockReturnValue(null)
    sendMock.mockResolvedValue({ url: 'https://flame-enrich.org/w/x', workspace: 'x', lists: [] })
    // a: TP53 (COX-2 is ambiguous), c: TP53 + PTGS2 → columns "only c" (PTGS2) and "a ∩ c" (TP53).
    const c = makeDoc('c', ['TP53 PTGS2'], { TP53: 'p', PTGS2: 'x' }, { p: [TP53], x: [PTGS2] }, { name: 'three.pdf' })
    render([a, c], new Set())
    const columns = [...container.querySelectorAll<SVGGElement>('.upset-col')]
    expect(columns.map((g) => g.getAttribute('aria-label'))).toEqual([
      'Genes only in three.pdf: 1 gene',
      'Genes in all 2 documents/sheets: 1 gene',
    ])
    act(() => columns[1].dispatchEvent(new MouseEvent('click', { bubbles: true })))
    expect(columns[1].getAttribute('aria-pressed')).toBe('true')
    const row = container.querySelector<HTMLInputElement>('input[data-intersection]')!
    expect(row.checked).toBe(true)
    expect(row.closest('li')!.textContent).toContain('one ∩ three (only)')

    act(() => button('Send only the intersections').click())
    expect(sendButton().textContent).toContain('Send 1 list to Flame')
    act(() => sendButton().click())
    await flush()
    expect(sendMock.mock.calls[0][0].lists).toEqual([{ name: 'one ∩ three (only)', genes: [TP53.id] }])

    // "At least these documents": the single-document column now holds both of three.pdf's genes.
    act(() => container.querySelectorAll<HTMLInputElement>('input[name=fl-upset-mode]')[1].click())
    expect(container.querySelector('.upset-col')!.getAttribute('aria-label')).toBe('Genes in three.pdf: 2 genes')
  })

  it('explains Flame’s list limit before sending', () => {
    const docs = Array.from({ length: 11 }, (_, i) => makeDoc(`d${i}`, ['TP53'], { TP53: 'p' }, { p: [TP53] }, { name: `doc${i}.pdf` }))
    render(docs, new Set([refKey(TP53)]))
    expect(sendButton().disabled).toBe(true)
    expect(container.querySelector('.fl-warn')!.textContent).toContain('at most 10 lists')
    act(() => radio('fl-mode', 1).click())
    expect(sendButton().disabled).toBe(false)
  })
})
