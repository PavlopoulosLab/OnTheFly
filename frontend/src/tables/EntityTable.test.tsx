import { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ParamItem } from '../params/runParams'
import type { DocumentSection, LoadedDocument, RefKey } from '../types'
import { refKey } from '../types'
import EntityTable from './EntityTable'
import type { Mention } from './grouping'
import { ASPIRIN, CANCER, MT_CO2, PTGS2, TP53, makeDoc } from './testDocs'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const docA = makeDoc(
  'a',
  ['p53 p53 p53 aspirin aspirin COX-2 PTGS2'],
  { p53: 'p', aspirin: 'c', 'COX-2': 'amb', PTGS2: 'ptgs2' },
  { p: [TP53], c: [ASPIRIN], amb: [PTGS2, MT_CO2], ptgs2: [PTGS2] },
)
const docB = makeDoc('b', ['TP53'], { TP53: 'x' }, { x: [TP53] })
const proteinInfo = { [TP53.id]: { id: TP53.id, name: 'TP53', annotation: 'Cellular tumor antigen p53' } }
// Mixed-category ambiguity: "ASA" is aspirin or a disease.
const docM = makeDoc(
  'm',
  ['ASA aspirin cancer TP53'],
  { ASA: 'mix', aspirin: 'c', cancer: 'd', TP53: 'p' },
  { mix: [ASPIRIN, CANCER], c: [ASPIRIN], d: [CANCER], p: [TP53] },
)
const SHEET_1: DocumentSection = { name: 'Sheet 1', firstPage: 0, lastPage: 1 }
const SHEET_2: DocumentSection = { name: 'Sheet 2', firstPage: 2, lastPage: 2 }
const SHEET_3: DocumentSection = { name: 'Sheet 3', firstPage: 3, lastPage: 3 }
const book = makeDoc(
  'book',
  ['TP53 aspirin', 'TP53', 'cancer', 'nothing here'],
  { TP53: 'p', aspirin: 'c', cancer: 'd' },
  { p: [TP53], c: [ASPIRIN], d: [CANCER] },
  { name: 'book.xlsx', sections: [SHEET_1, SHEET_2, SHEET_3] },
)

let container: HTMLDivElement
let root: Root
beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

interface Scope {
  docId: string | null
  section: DocumentSection | null
}

/** Renders the table with real selection state; returns the selection, the focus spy and a scope setter. */
function renderTable(
  docs: LoadedDocument[],
  scopeDocId: string | null,
  onFocusMention = vi.fn<(m: Mention) => void>(),
  scopeSection: DocumentSection | null = null,
  onViewParams?: (items: ParamItem[]) => void,
) {
  const selection: { current: Set<RefKey> } = { current: new Set() }
  const scopeSetter: { current: (s: Scope) => void } = { current: () => {} }
  function Harness() {
    const [selected, setSelected] = useState<Set<RefKey>>(new Set())
    const [scope, setScope] = useState<Scope>({ docId: scopeDocId, section: scopeSection })
    selection.current = selected
    scopeSetter.current = setScope
    return (
      <EntityTable
        docs={docs}
        scopeDocId={scope.docId}
        scopeSection={scope.section}
        proteinInfo={proteinInfo}
        onFocusMention={onFocusMention}
        onViewParams={onViewParams}
        selected={selected}
        onSelect={(keys, on) =>
          setSelected((prev) => {
            const next = new Set(prev)
            for (const k of keys) if (on) next.add(k)
            else next.delete(k)
            return next
          })
        }
      />
    )
  }
  act(() => root.render(<Harness />))
  const setScope = (docId: string | null, section: DocumentSection | null = null) =>
    act(() => scopeSetter.current({ docId, section }))
  return { selection, onFocusMention, setScope }
}

const bodyRows = () => [...container.querySelectorAll('tbody tr')] as HTMLTableRowElement[]
const names = () => bodyRows().map((tr) => tr.querySelector('.et-name')!.childNodes[0].textContent)
const button = (text: string) => [...container.querySelectorAll('button')].find((b) => b.textContent?.trim().startsWith(text))!
const click = (el: Element) => act(() => (el as HTMLElement).click())
const tabs = () => [...container.querySelectorAll('[role="tab"]')] as HTMLButtonElement[]
const tab = (label: string) => tabs().find((t) => t.textContent?.startsWith(label))!
const status = () => container.querySelector('.et-status')!.textContent
/** jsdom's Blob has no text(). */
const blobText = (b: Blob) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(String(r.result))
    r.onerror = () => reject(r.error)
    r.readAsText(b)
  })
const keyDown = (el: Element, key: string) =>
  act(() => {
    el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))
  })

describe('EntityTable', () => {
  it('reports its settings for the "Parameters used" box', () => {
    const reported: ParamItem[][] = []
    renderTable([docA], 'a', undefined, null, (items) => reported.push(items))
    const last = () => Object.fromEntries(reported[reported.length - 1].map((p) => [p.label, p.value]))
    expect(last()['Sorted by']).toBe('Mentions, descending')
    expect(last()['Search']).toBe('none')
    expect(last()['Ambiguous candidates in Select all']).toBe('not included')
    click(button('Name'))
    expect(last()['Sorted by']).toBe('Name, ascending')
  })

  it('shows a friendly message when nothing is annotated', () => {
    renderTable([{ ...docA, annotation: undefined, status: 'ready' }], null)
    expect(container.textContent).toContain('No annotated document yet')
  })

  it('shows a friendly message when no entities were found', () => {
    renderTable([makeDoc('z', ['nothing here'], {}, {})], 'z')
    expect(container.textContent).toContain('No entities were found in this document')
  })

  it('selects a row by clicking anywhere on it, as in Flame, but not when clicking a link or button', () => {
    const { selection } = renderTable([docA], 'a')
    const tp53 = bodyRows().find((tr) => tr.querySelector('.et-name')?.textContent?.startsWith('TP53'))!
    click(tp53.querySelector('.et-name')!)
    expect([...selection.current]).toEqual(['9606:ENSP00000269305'])
    expect(tp53.className).toContain('et-selected')
    // Links and the mentions button keep their own behaviour.
    const link = tp53.querySelector('a')!
    link.addEventListener('click', (e) => e.preventDefault())
    click(link)
    click(tp53.querySelector('.et-mentions')!)
    expect([...selection.current]).toEqual(['9606:ENSP00000269305'])
    click(tp53.querySelector('.et-name')!)
    expect(selection.current.size).toBe(0)
  })

  it('shows sort arrows only on the sorted column, as in Flame', () => {
    renderTable([docA], 'a')
    const icons = [...container.querySelectorAll('th .et-sort-icon')]
    expect(icons).toHaveLength(1)
    expect(icons[0].closest('th')!.textContent).toContain('Mentions')
    expect(icons[0].textContent).toBe('▼')
  })

  it('sorts by mentions descending by default and toggles with header clicks', () => {
    renderTable([docA], 'a')
    expect(names()).toEqual(['TP53', 'aspirin', 'COX-2', 'PTGS2'])
    const nameHeader = [...container.querySelectorAll('th')].find((th) => th.textContent?.startsWith('Name'))!
    expect(nameHeader.getAttribute('aria-sort')).toBe('none')
    click(nameHeader.querySelector('button')!)
    expect(nameHeader.getAttribute('aria-sort')).toBe('ascending')
    expect(names()).toEqual(['aspirin', 'COX-2', 'PTGS2', 'TP53'])
    click(nameHeader.querySelector('button')!)
    expect(nameHeader.getAttribute('aria-sort')).toBe('descending')
    expect(names()[0]).toBe('TP53')
  })

  it('adds a Documents column only for all documents', () => {
    renderTable([docA, docB], null)
    expect([...container.querySelectorAll('th')].some((th) => th.textContent?.startsWith('Documents'))).toBe(true)
    expect(bodyRows()[0].textContent).toContain('a.pdf (3)')
    expect(bodyRows()[0].textContent).toContain('b.pdf (1)')
  })

  it('selects all visible unambiguous rows, and ambiguous candidates only when opted in', () => {
    const { selection } = renderTable([docA], 'a')
    click(button('Select all'))
    expect([...selection.current].sort()).toEqual([refKey(TP53), refKey(ASPIRIN), refKey(PTGS2)].sort())
    expect(status()).toContain('3 selected here · 3 selected in total (2 genes)')

    const optIn = [...container.querySelectorAll('label')].find((l) => l.textContent?.includes('Include ambiguous'))!
    click(optIn.querySelector('input')!)
    click(button('Select all'))
    expect(selection.current.has(refKey(MT_CO2))).toBe(true)

    click(button('Select none'))
    expect(selection.current.size).toBe(0)
  })

  it('expands ambiguous rows into selectable candidates and flags "also found unambiguously"', () => {
    const { selection } = renderTable([docA], 'a')
    const ambRow = bodyRows().find((tr) => tr.classList.contains('et-ambiguous'))!
    expect(ambRow.textContent).toContain('Ambiguous · 2')
    expect(ambRow.textContent).toContain('one candidate also found unambiguously')
    click(ambRow.querySelector('.et-expand')!)
    const subRows = bodyRows().filter((tr) => tr.classList.contains('et-candidate'))
    expect(subRows).toHaveLength(2)
    expect(subRows.some((tr) => tr.textContent?.includes('also found unambiguously'))).toBe(true)
    click(subRows.find((tr) => tr.textContent?.includes(MT_CO2.id))!.querySelector('input')!)
    expect([...selection.current]).toEqual([refKey(MT_CO2)])
  })

  it('cycles through the mentions of a row', () => {
    const { onFocusMention } = renderTable([docA], 'a')
    const mentions = bodyRows()[0].querySelector('.et-mentions')!
    click(mentions)
    click(mentions)
    click(mentions)
    click(mentions)
    expect(onFocusMention.mock.calls.map(([m]) => m.start)).toEqual([0, 4, 8, 0])
    expect(mentions.textContent).toBe('1 / 3')
  })

  // --- category tabs ----------------------------------------------------

  it('renders ARIA tabs: All plus one per category group with matches, with counts', () => {
    renderTable([docM], 'm')
    const list = container.querySelector('[role="tablist"]')!
    expect(list.getAttribute('aria-label')).toBe('Entity categories')
    expect(tabs().map((t) => t.textContent)).toEqual(['All sources (4)', 'Genes/proteins (1)', 'Chemicals (2)', 'Diseases & phenotypes (2)'])
    const panel = container.querySelector('[role="tabpanel"]')!
    expect(tab('All sources').getAttribute('aria-selected')).toBe('true')
    expect(tab('All sources').tabIndex).toBe(0)
    expect(tab('Chemicals').getAttribute('aria-selected')).toBe('false')
    expect(tab('Chemicals').tabIndex).toBe(-1)
    expect(tabs().every((t) => t.getAttribute('aria-controls') === panel.id)).toBe(true)
    expect(panel.getAttribute('aria-labelledby')).toBe(tab('All sources').id)
    expect(names().sort()).toEqual(['ASA', 'aspirin', 'cancer', 'TP53'].sort())

    click(tab('Chemicals'))
    expect(tab('Chemicals').getAttribute('aria-selected')).toBe('true')
    expect(panel.getAttribute('aria-labelledby')).toBe(tab('Chemicals').id)
    expect(names().sort()).toEqual(['ASA', 'aspirin'])
    expect(status()).toContain('2 entities')
  })

  it('shows an ambiguous row in the tab of every candidate category, listing only that tab\'s candidates', () => {
    renderTable([docM], 'm')
    click(tab('Diseases'))
    expect(names().sort()).toEqual(['ASA', 'cancer'])
    const amb = bodyRows().find((tr) => tr.classList.contains('et-ambiguous'))!
    click(amb.querySelector('.et-expand')!)
    const subRows = bodyRows().filter((tr) => tr.classList.contains('et-candidate'))
    expect(subRows).toHaveLength(2)
    expect(subRows[0].textContent).toContain(CANCER.id)
    expect(subRows[1].textContent).toContain('1 more candidate is in other categories')
    click(tab('All sources'))
    expect(bodyRows().filter((tr) => tr.classList.contains('et-candidate')).map((tr) => tr.textContent)).toEqual([
      expect.stringContaining('CID 2244'),
      expect.stringContaining(CANCER.id),
    ])
  })

  it('moves between tabs with the arrow keys, Home and End', () => {
    renderTable([docM], 'm')
    act(() => tab('All sources').focus())
    keyDown(tab('All sources'), 'ArrowRight')
    expect(tab('Genes').getAttribute('aria-selected')).toBe('true')
    expect(document.activeElement).toBe(tab('Genes'))
    keyDown(tab('Genes'), 'End')
    expect(document.activeElement).toBe(tab('Diseases'))
    keyDown(tab('Diseases'), 'ArrowRight')
    expect(document.activeElement).toBe(tab('All sources'))
    keyDown(tab('All sources'), 'ArrowLeft')
    expect(tab('Diseases').getAttribute('aria-selected')).toBe('true')
    keyDown(tab('Diseases'), 'Home')
    expect(tab('All sources').getAttribute('aria-selected')).toBe('true')
    expect(tabs().filter((t) => t.tabIndex === 0)).toEqual([tab('All sources')])
  })

  it('remembers the active tab per scope and falls back to All', () => {
    const { setScope } = renderTable([docM, docA], 'm')
    click(tab('Chemicals'))
    setScope('a')
    expect(tab('All sources').getAttribute('aria-selected')).toBe('true')
    click(tab('Genes'))
    setScope('m')
    expect(tab('Chemicals').getAttribute('aria-selected')).toBe('true')
    setScope(null)
    expect(tab('All sources').getAttribute('aria-selected')).toBe('true')
    setScope('a')
    expect(tab('Genes').getAttribute('aria-selected')).toBe('true')
  })

  it('Select all / Select none act on the current tab; Clear whole selection clears everything', () => {
    const { selection } = renderTable([docM], 'm')
    click(tab('Genes'))
    click(button('Select all'))
    expect([...selection.current]).toEqual([refKey(TP53)])
    click(tab('Chemicals'))
    expect(status()).toContain('0 selected here · 1 selected in total (1 gene)')
    expect(button('Select none').disabled).toBe(true)
    click(button('Select all'))
    expect([...selection.current].sort()).toEqual([refKey(TP53), refKey(ASPIRIN)].sort())
    expect(status()).toContain('1 selected here · 2 selected in total (1 gene)')

    click(button('Select none'))
    expect([...selection.current]).toEqual([refKey(TP53)])

    // Ambiguous candidates of other categories are not selected from this tab.
    click(tab('Diseases'))
    click([...container.querySelectorAll('label')].find((l) => l.textContent?.includes('Include ambiguous'))!.querySelector('input')!)
    click(button('Select all'))
    expect([...selection.current].sort()).toEqual([refKey(TP53), refKey(CANCER)].sort())

    click(button('Clear whole selection'))
    expect(selection.current.size).toBe(0)
    expect(button('Clear whole selection').disabled).toBe(true)
  })

  it('names the CSV after scope and tab and exports only the tab\'s visible rows', async () => {
    const blobs: Blob[] = []
    const downloads: string[] = []
    const original = { createObjectURL: URL.createObjectURL, revokeObjectURL: URL.revokeObjectURL }
    Object.assign(URL, { createObjectURL: (b: Blob) => (blobs.push(b), 'blob:test'), revokeObjectURL: vi.fn() })
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      downloads.push(this.download)
    })
    try {
      const { setScope } = renderTable([docM, book], 'm')
      click(tab('Genes'))
      click(button('Download CSV'))
      expect(downloads.at(-1)).toBe('onthefly_m.pdf_genes.csv')
      const lines = (await blobText(blobs.at(-1)!)).trim().split('\r\n')
      expect(lines).toHaveLength(2)
      expect(lines[1]).toMatch(/^TP53,Gene \/ protein,/)

      click(tab('Diseases'))
      click(button('Download CSV'))
      expect(downloads.at(-1)).toBe('onthefly_m.pdf_diseases_phenotypes.csv')

      setScope(null)
      click(button('Download CSV'))
      expect(downloads.at(-1)).toBe('onthefly_all_documents_all.csv')
      expect(await blobText(blobs.at(-1)!)).toContain('book.xlsx › Sheet 1 (2)')

      setScope('book', SHEET_2)
      click(tab('Diseases'))
      click(button('Download CSV'))
      expect(downloads.at(-1)).toBe('onthefly_book.xlsx_Sheet_2_diseases_phenotypes.csv')
    } finally {
      clickSpy.mockRestore()
      await new Promise((resolve) => setTimeout(resolve, 0)) // let the deferred revokeObjectURL calls run first
      Object.assign(URL, original)
    }
  })

  // --- worksheets -----------------------------------------------------------

  it('restricts the table to one worksheet', () => {
    const { onFocusMention, setScope } = renderTable([book, docB], 'book', undefined, SHEET_1)
    expect(names()).toEqual(['TP53', 'aspirin'])
    expect(tabs().map((t) => t.textContent)).toEqual(['All sources (2)', 'Genes/proteins (1)', 'Chemicals (1)'])
    const mentions = bodyRows()[0].querySelector('.et-mentions')!
    click(mentions)
    click(mentions)
    click(mentions)
    expect(onFocusMention.mock.calls.map(([m]) => m.page)).toEqual([0, 1, 0])

    setScope('book', SHEET_2)
    expect(names()).toEqual(['cancer'])
    setScope('book', SHEET_3)
    expect(container.textContent).toContain('No entities were found in this sheet')
    setScope('book', null)
    expect(names()).toEqual(['TP53', 'aspirin', 'cancer'])
  })

  it('names spreadsheet sheets in the Documents column for all documents', () => {
    renderTable([book, docB], null)
    const row = (name: string) => bodyRows().find((tr) => tr.querySelector('.et-name')!.childNodes[0].textContent === name)!
    const docsOf = (name: string) => [...row(name).querySelectorAll('.et-docs li')].map((li) => li.textContent)
    expect(docsOf('TP53')).toEqual(['book.xlsx › Sheet 1 (2)', 'b.pdf (1)'])
    expect(docsOf('cancer')).toEqual(['book.xlsx › Sheet 2 (1)'])
  })
})
