import type { KeyboardEvent } from 'react'
import type { LoadedDocument } from '../types'
import { statusText } from './DocumentList'

interface DocumentTabsProps {
  docs: LoadedDocument[]
  activeDocId: string | null
  onActivate: (docId: string) => void
  /** The "Add documents" view is shown instead of a document. */
  addOpen?: boolean
  /** Shows the "Add documents" view. */
  onAdd?: () => void
  /** Closes a document (the app asks "Are you sure?" first). */
  onClose?: (docId: string) => void
}

export const tabId = (docId: string) => `doc-tab-${docId}`
export const panelId = (docId: string) => `doc-panel-${docId}`

/** One tab per document (ARIA tabs pattern: arrow keys, Home and End move between tabs). */
export default function DocumentTabs({ docs, activeDocId, onActivate, addOpen = false, onAdd, onClose }: DocumentTabsProps) {
  const onKeyDown = (e: KeyboardEvent) => {
    const i = docs.findIndex((d) => d.info.id === activeDocId)
    let next = -1
    if (e.key === 'ArrowRight') next = (i + 1) % docs.length
    else if (e.key === 'ArrowLeft') next = (i - 1 + docs.length) % docs.length
    else if (e.key === 'Home') next = 0
    else if (e.key === 'End') next = docs.length - 1
    if ((e.key === 'Delete' || e.key === 'Backspace') && onClose && i >= 0) {
      e.preventDefault()
      onClose(docs[i].info.id)
      return
    }
    if (next < 0) return
    e.preventDefault()
    const id = docs[next].info.id
    onActivate(id)
    // Focus after React has re-rendered the roving tabindex.
    requestAnimationFrame(() => document.getElementById(tabId(id))?.focus())
  }

  return (
    <div className="doc-tabs-bar">
    <div className="doc-tabs" role="tablist" aria-label="Documents" onKeyDown={onKeyDown}>
      {docs.map((doc) => {
        const active = !addOpen && doc.info.id === activeDocId
        return (
          <span key={doc.info.id} className={`doc-tab-wrap${active ? ' is-active' : ''}`}>
          <button
            id={tabId(doc.info.id)}
            type="button"
            role="tab"
            aria-selected={active}
            aria-controls={panelId(doc.info.id)}
            tabIndex={active ? 0 : -1}
            className="doc-tab"
            onClick={() => onActivate(doc.info.id)}
            title={`${doc.info.name} — ${statusText(doc)}`}
          >
            <span className={`status-dot status-${doc.status}`} aria-hidden="true" />
            <span className="doc-tab-name">{doc.info.name}</span>
          </button>
            {onClose && (
              // Mouse shortcut only (kept out of the tab list's keyboard order and of screen readers, which the
              // tabs pattern requires): keyboard users press Delete on the tab, or use the document list.
              <button
                type="button"
                className="doc-tab-close"
                tabIndex={-1}
                aria-hidden="true"
                onClick={() => onClose(doc.info.id)}
                aria-label={`Close ${doc.info.name}`}
                title="Close this document"
              >
                ×
              </button>
            )}
          </span>
        )
      })}
    </div>
      {onAdd && (
        <button
          type="button"
          className={`doc-tab-add${addOpen ? ' is-active' : ''}`}
          onClick={onAdd}
          aria-pressed={addOpen}
          title="Add more documents: files, pasted text, articles, examples or a saved session"
        >
          <span aria-hidden="true">+</span> Add documents
        </button>
      )}
    </div>
  )
}
