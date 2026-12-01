import { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LoadedDocument, RefKey } from '../types'
import { refKey } from '../types'
import EntityTable from './EntityTable'
import type { Mention } from './grouping'
import { ASPIRIN, MT_CO2, PTGS2, TP53, makeDoc } from './testDocs'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const docA = makeDoc(
  'a',
  ['p53 p53 p53 aspirin aspirin COX-2 PTGS2'],
  { p53: 'p', aspirin: 'c', 'COX-2': 'amb', PTGS2: 'ptgs2' },
  { p: [TP53], c: [ASPIRIN], amb: [PTGS2, MT_CO2], ptgs2: [PTGS2] },
)
const docB = makeDoc('b', ['TP53'], { TP53: 'x' }, { x: [TP53] })
const proteinInfo = { [TP53.id]: { id: TP53.id, name: 'TP53', annotation: 'Cellular tumor antigen p53' } }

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

/** Renders the table with real selection state; returns the selection spy. */
function renderTable(docs: LoadedDocument[], scopeDocId: string | null, onFocusMention = vi.fn<(m: Mention) => void>()) {
  const selection: { current: Set<RefKey> } = { current: new Set() }
  function Harness() {
    const [selected, setSelected] = useState<Set<RefKey>>(new Set())
    selection.current = selected
    return (
      <EntityTable
        docs={docs}
        scopeDocId={scopeDocId}
        proteinInfo={proteinInfo}
        onFocusMention={onFocusMention}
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
  return { selection, onFocusMention }
}

const bodyRows = () => [...container.querySelectorAll('tbody tr')] as HTMLTableRowElement[]
const names = () => bodyRows().map((tr) => tr.querySelector('.et-name')!.childNodes[0].textContent)
const button = (text: string) => [...container.querySelectorAll('button')].find((b) => b.textContent?.trim().startsWith(text))!
const click = (el: Element) => act(() => (el as HTMLElement).click())

describe('EntityTable', () => {
  it('shows a friendly message when nothing is annotated', () => {
    renderTable([{ ...docA, annotation: undefined, status: 'ready' }], null)
    expect(container.textContent).toContain('No annotated document yet')
  })

  it('shows a friendly message when no entities were found', () => {
    renderTable([makeDoc('z', ['nothing here'], {}, {})], 'z')
    expect(container.textContent).toContain('No entities were found in this document')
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
    expect(container.textContent).toContain('3 selected (2 genes/proteins)')

    const optIn = [...container.querySelectorAll('label')].find((l) => l.textContent?.includes('Include ambiguous'))!
    click(optIn.querySelector('input')!)
    click(button('Select all'))
    expect(selection.current.has(refKey(MT_CO2))).toBe(true)

    click(button('Select none'))
    expect(selection.current.size).toBe(0)
  })

  it('filters with category chips and the search box; Select all acts on visible rows only', () => {
    const { selection } = renderTable([docA], 'a')
    const proteinChip = [...container.querySelectorAll('.et-chip')].find((c) => c.textContent?.includes('Gene / protein'))!
    expect(proteinChip.textContent).toContain('3') // TP53, COX-2 (ambiguous), PTGS2
    click(proteinChip)
    expect(proteinChip.getAttribute('aria-pressed')).toBe('false')
    expect(names()).toEqual(['aspirin'])
    click(button('Select all'))
    expect([...selection.current]).toEqual([refKey(ASPIRIN)])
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
})
