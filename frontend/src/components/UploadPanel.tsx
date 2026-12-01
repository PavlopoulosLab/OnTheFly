import { useId, useRef, useState, type DragEvent } from 'react'
import type { AppConfig } from '../types'
import { EXAMPLES, type ExampleFile } from './examples'
import type { RejectedFile } from './files'

interface UploadPanelProps {
  config: AppConfig | null
  /** Number of documents loaded or being uploaded. */
  count: number
  /** Validates and starts uploading; returns the files that were refused. */
  onFiles: (files: File[]) => RejectedFile[]
  onExample: (example: ExampleFile) => Promise<void>
}

/** Drag & drop area with a file picker, client-side validation messages and "Try an example". */
export default function UploadPanel({ config, count, onFiles, onExample }: UploadPanelProps) {
  const inputRef = useRef<HTMLInputElement>(null)
  const hintId = useId()
  const [dragging, setDragging] = useState(false)
  const [rejected, setRejected] = useState<RejectedFile[]>([])
  const [exampleError, setExampleError] = useState<string | null>(null)
  const [loadingExample, setLoadingExample] = useState<string | null>(null)

  const disabled = !config
  const full = !!config && count >= config.maxFiles

  const take = (files: File[]) => {
    if (files.length === 0) return
    setRejected(onFiles(files))
  }

  const onDrop = (e: DragEvent) => {
    e.preventDefault()
    setDragging(false)
    if (!disabled) take(Array.from(e.dataTransfer.files))
  }

  const tryExample = async (ex: ExampleFile) => {
    setExampleError(null)
    setLoadingExample(ex.file)
    try {
      await onExample(ex)
    } catch (err) {
      setExampleError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoadingExample(null)
    }
  }

  const examples = EXAMPLES.filter((ex) => !ex.needs || config?.converters[ex.needs])

  return (
    <div className="upload">
      <div
        className={`dropzone${dragging ? ' is-dragging' : ''}${disabled || full ? ' is-disabled' : ''}`}
        onDragOver={(e) => {
          e.preventDefault()
          e.dataTransfer.dropEffect = disabled || full ? 'none' : 'copy'
          setDragging(true)
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
      >
        <svg className="dropzone-icon" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 16V4m0 0-4.5 4.5M12 4l4.5 4.5M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3" />
        </svg>
        <p className="dropzone-title">Drop files here</p>
        <p className="dropzone-or">or</p>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => inputRef.current?.click()}
          disabled={disabled || full}
          aria-describedby={hintId}
        >
          Choose files…
        </button>
        <input
          ref={inputRef}
          type="file"
          multiple
          hidden
          accept={config?.acceptedExtensions.join(',')}
          onChange={(e) => {
            take(Array.from(e.target.files ?? []))
            e.target.value = '' // allow choosing the same file again
          }}
        />
        <p id={hintId} className="hint">
          {config ? (
            <>
              PDF, Word, Excel, OpenOffice, RTF, text, CSV/TSV, XML, images and PostScript. Up to {config.maxFiles}{' '}
              documents, {config.maxFileMB} MB each. <a href="#/help">Details</a>
            </>
          ) : (
            'Connecting to the server…'
          )}
        </p>
      </div>

      {full && (
        <p className="notice notice-info" role="status">
          The limit of {config?.maxFiles} documents is reached. Remove a document to add another.
        </p>
      )}

      {rejected.length > 0 && (
        <div className="notice notice-error" role="alert">
          <div className="notice-head">
            <strong>
              {rejected.length === 1 ? 'One file was not added' : `${rejected.length} files were not added`}
            </strong>
            <button type="button" className="btn-icon" onClick={() => setRejected([])} aria-label="Dismiss">
              ×
            </button>
          </div>
          <ul>
            {rejected.map((r, i) => (
              <li key={`${r.name}-${i}`}>
                <span className="filename">{r.name}</span>: {r.reason}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="examples">
        <span className="examples-label" id={`${hintId}-ex`}>
          Try an example:
        </span>
        <ul aria-labelledby={`${hintId}-ex`}>
          {examples.map((ex) => (
            <li key={ex.file}>
              <button
                type="button"
                className="chip"
                title={ex.description}
                onClick={() => tryExample(ex)}
                disabled={disabled || full || loadingExample !== null}
              >
                {loadingExample === ex.file ? 'Loading…' : ex.label}
              </button>
            </li>
          ))}
        </ul>
        {exampleError && (
          <p className="notice notice-error" role="alert">
            {exampleError}
          </p>
        )}
      </div>
    </div>
  )
}
