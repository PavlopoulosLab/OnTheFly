import { useId, useRef, useState, type KeyboardEvent } from 'react'
import { apiPath } from '../api'
import type { ExampleFile } from '../types'
import { formatBytes } from './files'
import { groupExamples, unavailableReason } from './examples'

interface ExamplesMenuProps {
  /** Examples from GET /api/examples; null while loading. */
  examples: ExampleFile[] | null
  error: string | null
  onRetry: () => void
  /** Opens the example as a document; returns why it was refused, or null. */
  onOpen: (file: string) => string | null
  /** Example files being converted right now. */
  loading: ReadonlySet<string>
  /** True when no more documents can be added (server not reachable or limit reached). */
  disabled: boolean
  /** Start with the list shown (e.g. while no document is open). */
  defaultOpen?: boolean
}

/**
 * "Examples" disclosure in the upload area: the bundled example files by group. One click opens an
 * example in its own document tab (annotated automatically); every example can also be downloaded.
 */
export default function ExamplesMenu({ examples, error, onRetry, onOpen, loading, disabled, defaultOpen = false }: ExamplesMenuProps) {
  const [open, setOpen] = useState(defaultOpen)
  const [refusal, setRefusal] = useState<string | null>(null)
  const panelId = useId()
  const toggleRef = useRef<HTMLButtonElement>(null)

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && open) {
      e.stopPropagation()
      setOpen(false)
      toggleRef.current?.focus()
    }
  }

  const openExample = (ex: ExampleFile) => {
    setRefusal(onOpen(ex.file))
  }

  const groups = examples ? groupExamples(examples) : []

  return (
    <div className="examples" onKeyDown={onKeyDown}>
      <button
        ref={toggleRef}
        type="button"
        className="btn btn-secondary btn-block examples-toggle"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((o) => !o)}
      >
        <svg className="examples-caret" viewBox="0 0 24 24" aria-hidden="true">
          <path d="m9 6 6 6-6 6" />
        </svg>
        Examples{examples && examples.length > 0 ? ` (${examples.length})` : ''}
      </button>

      <div id={panelId} className="examples-panel" hidden={!open}>
        {error ? (
          <p className="notice notice-error" role="alert">
            The examples could not be loaded: {error}{' '}
            <button type="button" className="btn btn-link" onClick={onRetry}>
              Retry
            </button>
          </p>
        ) : !examples ? (
          <p className="hint">
            <span className="spinner" aria-hidden="true" /> Loading the examples…
          </p>
        ) : groups.length === 0 ? (
          <p className="hint">No example files are installed on this server.</p>
        ) : (
          <>
            <p className="hint">Click an example to open it in its own tab; it is annotated automatically.</p>
            {groups.map((g) => (
              <section key={g.group} className="examples-group" aria-label={g.title}>
                <h3 className="examples-group-title">{g.title}</h3>
                <ul className="examples-list">
                  {g.items.map((ex) => {
                    const reason = unavailableReason(ex)
                    const busy = loading.has(ex.file)
                    return (
                      <li key={ex.file} className="example-item">
                        <button
                          type="button"
                          className="example-open"
                          onClick={() => openExample(ex)}
                          disabled={disabled || !!reason || busy}
                          title={reason ? `${ex.file}: ${reason}` : `Open ${ex.file}`}
                        >
                          {busy && <span className="spinner" aria-hidden="true" />}
                          <span className="example-label">{ex.label}</span>
                          {reason && <span className="example-reason">({reason})</span>}
                        </button>
                        <a
                          className="example-download"
                          href={apiPath(ex.downloadUrl)}
                          download={ex.file}
                          title={`Download ${ex.file}${ex.sizeBytes ? ` (${formatBytes(ex.sizeBytes)})` : ''}`}
                        >
                          <svg viewBox="0 0 24 24" aria-hidden="true">
                            <path d="M12 4v11m0 0-4.5-4.5M12 15l4.5-4.5M5 20h14" />
                          </svg>
                          <span className="visually-hidden">Download {ex.label}</span>
                        </a>
                      </li>
                    )
                  })}
                </ul>
              </section>
            ))}
          </>
        )}
        {refusal && (
          <p className="notice notice-error" role="alert">
            {refusal}
          </p>
        )}
      </div>
    </div>
  )
}
