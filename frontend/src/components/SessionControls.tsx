// "Save session" / "Open session…" buttons of the Documents section.
import { useRef } from 'react'
import { SESSION_EXTENSION } from '../session'

interface SessionControlsProps {
  canSave: boolean
  busy: boolean
  onSave: () => void
  onOpen: (file: File) => void
  /** Downloads an HTML report of the annotated documents. */
  onReport: () => void
  canReport: boolean
  /** Progress or result of the last save/open. */
  status: { text: string; kind: 'info' | 'error' } | null
}

export default function SessionControls({ canSave, busy, onSave, onOpen, onReport, canReport, status }: SessionControlsProps) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <div className="session-controls">
      <div className="session-buttons">
        <button
          type="button"
          className="btn btn-secondary btn-small-text"
          onClick={onSave}
          disabled={!canSave || busy}
          title="Save the documents, their annotations, organisms, settings and selection in one file, to reopen later"
        >
          Save session
        </button>
        <button
          type="button"
          className="btn btn-secondary btn-small-text"
          onClick={() => input.current?.click()}
          disabled={busy}
          title={`Open a session saved with OnTheFly (${SESSION_EXTENSION})`}
        >
          Open session…
        </button>
        <button
          type="button"
          className="btn btn-secondary btn-small-text"
          onClick={onReport}
          disabled={!canReport || busy}
          title="Download an HTML report: parameters used, per-document summary, most frequent terms, all entities with database links and the gene list (opens offline, prints to PDF)"
        >
          Report
        </button>
        <input
          ref={input}
          type="file"
          accept=".json,application/json"
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0]
            e.target.value = ''
            if (file) onOpen(file)
          }}
        />
      </div>
      {status && (
        <p className={status.kind === 'error' ? 'notice notice-error' : 'hint'} role={status.kind === 'error' ? 'alert' : 'status'}>
          {busy && <span className="spinner" aria-hidden="true" />} {status.text}
        </p>
      )}
    </div>
  )
}
