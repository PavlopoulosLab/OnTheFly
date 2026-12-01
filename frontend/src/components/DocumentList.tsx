import type { LoadedDocument } from '../types'
import { matchCount } from './docState'
import { formatBytes, SOURCE_FORMAT_LABEL } from './files'

/** A file the user added that has no DocumentInfo yet (queued, uploading/converting, or failed). */
export interface PendingUpload {
  localId: string
  name: string
  size: number
  status: 'queued' | 'uploading' | 'error'
  error?: string
}

interface DocumentListProps {
  docs: LoadedDocument[]
  uploads: PendingUpload[]
  activeDocId: string | null
  onActivate: (docId: string) => void
  onRemove: (docId: string) => void
  onRetry: (docId: string) => void
  onCancelUpload: (localId: string) => void
}

export function statusText(doc: LoadedDocument): string {
  switch (doc.status) {
    case 'uploading':
      return 'Uploading…'
    case 'ready':
      return doc.pageTexts ? 'Not annotated' : 'Reading text…'
    case 'annotating':
      return 'Annotating…'
    case 'annotated': {
      const n = matchCount(doc)
      return n === 1 ? '1 match' : `${n.toLocaleString()} matches`
    }
    case 'error':
      return 'Error'
  }
}

export function StatusBadge({ doc }: { doc: LoadedDocument }) {
  const busy = doc.status === 'annotating' || doc.status === 'uploading' || (doc.status === 'ready' && !doc.pageTexts)
  return (
    <span className={`badge badge-${doc.status}`}>
      {busy && <span className="spinner" aria-hidden="true" />}
      {statusText(doc)}
    </span>
  )
}

export default function DocumentList({
  docs,
  uploads,
  activeDocId,
  onActivate,
  onRemove,
  onRetry,
  onCancelUpload,
}: DocumentListProps) {
  if (docs.length === 0 && uploads.length === 0) {
    return <p className="empty-note">No documents yet. Upload a file or paste some text.</p>
  }

  return (
    <ul className="doc-list">
      {docs.map((doc) => {
        const warnings = [...doc.info.warnings, ...(doc.annotation?.warnings ?? [])]
        const pages = doc.pageTexts?.length
        return (
          <li key={doc.info.id} className={`doc-item${doc.info.id === activeDocId ? ' is-active' : ''}`}>
            <div className="doc-item-main">
              <button
                type="button"
                className="doc-name"
                onClick={() => onActivate(doc.info.id)}
                aria-current={doc.info.id === activeDocId ? 'true' : undefined}
                title={doc.info.name}
              >
                {doc.info.name}
              </button>
              <button
                type="button"
                className="btn-icon"
                onClick={() => onRemove(doc.info.id)}
                aria-label={`Remove ${doc.info.name}`}
                title="Remove document"
              >
                ×
              </button>
            </div>
            <div className="doc-meta">
              <span>{SOURCE_FORMAT_LABEL[doc.info.sourceFormat] ?? doc.info.sourceFormat}</span>
              <span>{formatBytes(doc.info.sizeBytes)}</span>
              {pages !== undefined && <span>{pages === 1 ? '1 page' : `${pages} pages`}</span>}
              <StatusBadge doc={doc} />
            </div>
            {doc.status === 'error' && (
              <div className="doc-error" role="alert">
                <span>{doc.error ?? 'Annotation failed.'}</span>
                {doc.pageTexts && (
                  <button type="button" className="btn btn-link" onClick={() => onRetry(doc.info.id)}>
                    Retry
                  </button>
                )}
              </div>
            )}
            {warnings.length > 0 && (
              <ul className="doc-warnings">
                {warnings.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            )}
          </li>
        )
      })}
      {uploads.map((u) => (
        <li key={u.localId} className={`doc-item is-pending${u.status === 'error' ? ' is-failed' : ''}`}>
          <div className="doc-item-main">
            <span className="doc-name" title={u.name}>
              {u.name}
            </span>
            <button
              type="button"
              className="btn-icon"
              onClick={() => onCancelUpload(u.localId)}
              aria-label={u.status === 'error' ? `Dismiss ${u.name}` : `Cancel upload of ${u.name}`}
              title={u.status === 'error' ? 'Dismiss' : 'Cancel'}
            >
              ×
            </button>
          </div>
          <div className="doc-meta">
            <span>{formatBytes(u.size)}</span>
            {u.status === 'queued' && <span className="badge badge-ready">Waiting…</span>}
            {u.status === 'uploading' && (
              <span className="badge badge-annotating">
                <span className="spinner" aria-hidden="true" />
                Uploading and converting…
              </span>
            )}
            {u.status === 'error' && <span className="badge badge-error">Upload failed</span>}
          </div>
          {u.status === 'uploading' && <div className="progress" role="progressbar" aria-label={`Uploading ${u.name}`} />}
          {u.status === 'error' && (
            <div className="doc-error" role="alert">
              {u.error}
            </div>
          )}
        </li>
      ))}
    </ul>
  )
}
