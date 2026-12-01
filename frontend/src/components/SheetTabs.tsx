import type { KeyboardEvent } from 'react'
import { sectionsOf } from '../sections'
import type { DocumentInfo } from '../types'
import { nextSheetTab } from './sheets'

interface SheetTabsProps {
  info: DocumentInfo
  /** Index into info.sections, or null for "All sheets". */
  active: number | null
  onChange: (docId: string, index: number | null) => void
}

const sheetTabId = (docId: string, index: number | null) => `sheet-tab-${docId}-${index ?? 'all'}`

const pagesLabel = (first: number, last: number) =>
  first === last ? `page ${first + 1}` : `pages ${first + 1}–${last + 1}`

/**
 * Worksheet tabs of a spreadsheet, shown under its document tab: "All sheets" and one tab per sheet
 * (ARIA tabs pattern). A workbook with a single sheet gets a caption with the sheet name instead.
 */
export default function SheetTabs({ info, active, onChange }: SheetTabsProps) {
  const sheets = sectionsOf(info)
  if (sheets.length === 0) return null
  if (sheets.length === 1) {
    return (
      <div className="sheet-tabs sheet-tabs-single">
        <span className="sheet-caption">
          Sheet: <strong>{sheets[0].name}</strong>
        </span>
      </div>
    )
  }

  const select = (index: number | null, moveFocus = false) => {
    onChange(info.id, index)
    if (moveFocus) requestAnimationFrame(() => document.getElementById(sheetTabId(info.id, index))?.focus())
  }

  const onKeyDown = (e: KeyboardEvent) => {
    const next = nextSheetTab(active, sheets.length, e.key)
    if (next === undefined) return
    e.preventDefault()
    select(next, true)
  }

  const tab = (index: number | null, label: string, title: string) => {
    const selected = active === index
    return (
      <button
        key={index ?? 'all'}
        id={sheetTabId(info.id, index)}
        type="button"
        role="tab"
        aria-selected={selected}
        tabIndex={selected ? 0 : -1}
        className={`sheet-tab${index === null ? ' sheet-tab-all' : ''}`}
        onClick={() => select(index)}
        title={title}
      >
        <span className="sheet-tab-name">{label}</span>
      </button>
    )
  }

  return (
    <div className="sheet-tabs" role="tablist" aria-label={`Sheets of ${info.name}`} onKeyDown={onKeyDown}>
      {tab(null, 'All sheets', `All ${sheets.length} sheets of ${info.name}`)}
      {sheets.map((s, i) => tab(i, s.name, `${s.name} (${pagesLabel(s.firstPage, s.lastPage)})`))}
    </div>
  )
}
