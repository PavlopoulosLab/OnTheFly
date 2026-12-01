import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, sendToFlame } from '../api'
import { MT_CO2, PTGS2, TP53, makeDoc } from '../tables/testDocs'
import type { AppConfig, Organism } from '../types'
import { refKey } from '../types'
import SendToFlame from './SendToFlame'

vi.mock('../api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../api')>()),
  sendToFlame: vi.fn(),
}))
const sendMock = vi.mocked(sendToFlame)

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const config = { flameUrl: 'https://flame-enricher.org' } as AppConfig
const organisms: Organism[] = [
  { taxid: 9606, species: 'Homo sapiens', common: 'human', inFlame: true },
  { taxid: 4932, species: 'Saccharomyces cerevisiae', common: 'baker’s yeast', inFlame: false },
]
const a = makeDoc('a', ['TP53 COX-2'], { TP53: 'p', 'COX-2': 'amb' }, { p: [TP53], amb: [PTGS2, MT_CO2] }, { name: 'one.pdf' })
const b = makeDoc('b', ['TP53'], { TP53: 'p' }, { p: [TP53] }, { name: 'two.pdf' })
const yeast = makeDoc('y', ['RAD51'], { RAD51: 'k' }, { k: [{ type: 4932, id: 'YER095W' }] }, { name: 'yeast.pdf', taxid: 4932 })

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
const flush = () => act(async () => {})

describe('SendToFlame', () => {
  it('shows the Flame logo and explains that Flame does the enrichment', () => {
    act(() => root.render(<SendToFlame docs={[a]} selected={new Set()} proteinInfo={{}} organisms={organisms} config={config} />))
    expect(container.querySelector('img.fl-logo')!.getAttribute('src')).toBe('/flame-logo.png')
    expect(container.textContent).toContain('Flame 3.0')
    expect(container.textContent).toContain('functional')
    expect(sendButton().disabled).toBe(true)
  })

  it('sends one list per document by default and opens the workspace in the pre-opened tab', async () => {
    const tab = { closed: false, opener: {}, location: { href: '' }, close: vi.fn(), document: document.implementation.createHTMLDocument() }
    const open = vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window)
    sendMock.mockResolvedValue({ url: 'https://flame-enricher.org/w/abc', workspace: 'abc', lists: [{ name: 'one.pdf', size: 2 }] })
    const selected = new Set([refKey(TP53), refKey(MT_CO2)])
    act(() => root.render(<SendToFlame docs={[a, b]} selected={selected} proteinInfo={{}} organisms={organisms} config={config} />))
    expect(container.textContent).toContain('2 selected genes/proteins will be sent in 2 lists')

    act(() => sendButton().click())
    expect(open).toHaveBeenCalledTimes(1) // synchronously, inside the click
    await flush()
    expect(sendMock).toHaveBeenCalledWith({
      organism: 9606,
      lists: [
        { name: 'one.pdf', genes: [TP53.id, MT_CO2.id] },
        { name: 'two.pdf', genes: [TP53.id] },
      ],
    })
    expect(tab.location.href).toBe('https://flame-enricher.org/w/abc')
    expect(tab.opener).toBeNull()
    expect(container.querySelector('.fl-result a')!.getAttribute('href')).toBe('https://flame-enricher.org/w/abc')
  })

  it('sends one merged list when chosen', async () => {
    vi.spyOn(window, 'open').mockReturnValue(null)
    sendMock.mockResolvedValue({ url: 'https://flame-enricher.org/w/x', workspace: 'x', lists: [] })
    act(() => root.render(<SendToFlame docs={[a, b]} selected={new Set([refKey(TP53)])} proteinInfo={{}} organisms={organisms} config={config} />))
    act(() => container.querySelectorAll<HTMLInputElement>('input[type=radio]')[1].click())
    act(() => sendButton().click())
    await flush()
    expect(sendMock.mock.calls[0][0].lists).toEqual([{ name: 'OnTheFly selection', genes: [TP53.id] }])
  })

  it('closes the tab and shows the server message on error', async () => {
    const tab = { closed: false, opener: {}, location: { href: '' }, close: vi.fn(), document: document.implementation.createHTMLDocument() }
    vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window)
    sendMock.mockRejectedValue(new ApiError(502, 'Flame is unreachable.'))
    act(() => root.render(<SendToFlame docs={[a]} selected={new Set([refKey(TP53)])} proteinInfo={{}} organisms={organisms} config={config} />))
    act(() => sendButton().click())
    await flush()
    expect(tab.close).toHaveBeenCalled()
    expect(container.querySelector('[role=alert]')!.textContent).toBe('Flame is unreachable.')
  })

  it('disables sending for organisms Flame does not support and offers a choice when organisms differ', () => {
    const selected = new Set([refKey(TP53), refKey({ type: 4932, id: 'YER095W' })])
    act(() => root.render(<SendToFlame docs={[yeast, { ...yeast, info: { ...yeast.info, id: 'y2', name: 'yeast2.pdf' } }, a]} selected={selected} proteinInfo={{}} organisms={organisms} config={config} />))
    expect(container.textContent).toContain('annotated with different organisms')
    expect(sendButton().disabled).toBe(true)
    expect(container.textContent).toContain('Flame 3.0 does not support Saccharomyces cerevisiae')
    const select = container.querySelector('select')!
    act(() => {
      select.value = '9606'
      select.dispatchEvent(new Event('change', { bubbles: true }))
    })
    expect(sendButton().disabled).toBe(false)
    expect(container.textContent).toContain('1 other selected gene is not in a document annotated with this organism')
  })
})
