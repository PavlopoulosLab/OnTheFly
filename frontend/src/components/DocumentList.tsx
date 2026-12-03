import { sectionsOf } from '../sections'
import type { LoadedDocument } from '../types'
import { matchCount } from './docState'
import { formatBytes, SOURCE_FORMAT_LABEL } from './files'
import { ProgressBar, TimedProgress } from './Progress'

/** A file the user added that has no DocumentInfo yet (queued, uploading/converting, or failed). */
export interface PendingUpload {
  localId: string
  name: string
  size: number
  status: 'queued' | 'uploading' | 'error'
  error?: string
  /** Set when this is a bundled example being opened (file name of the example). */
  example?: string
  /** An article from the literature (fetched by the server), for the labels. */
  kind?: 'article'
  /** Fraction of the file sent (uploads), and when the server started converting it, with its time limit (s). */
  sent?: number
  convertingSince?: number
  convertLimitS?: number
}

interface DocumentListProps {
  docs: LoadedDocument[]
  uploads: PendingUpload[]
  activeDocId: string | null
  onActivate: (docId: string) => void
  onRemove: (docId: string) => void
  /** Try again after an error: annotate again, or load the PDF again when it could not be displayed. */
  onRetry: (docId: string) => void
  onCancelUpload: (localId: string) => void
  /** Name of the organism a document is annotated with. */
  organismLabel: (doc: LoadedDocument) => string
  /** Choose another organism for one document and annotate it again. */
  onChangeOrganism: (docId: string) => void
  /** Copies a document to annotate it with another organism (compare runs). */
  onDuplicate?: (docId: string) => void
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
  organismLabel,
  onChangeOrganism,
  onDuplicate,
}: DocumentListProps) {
  if (docs.length === 0 && uploads.length === 0) {
    return <p className="empty-note">No documents yet. Upload a file or paste some text.</p>
  }

  return (
    <ul className="doc-list">
      {docs.map((doc) => {
        const warnings = [...doc.info.warnings, ...(doc.annotation?.warnings ?? [])]
        const pages = doc.pageTexts?.length
        const sheets = sectionsOf(doc.info).length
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
              {sheets > 0 && <span>{sheets === 1 ? '1 sheet' : `${sheets} sheets`}</span>}
              {pages !== undefined && <span>{pages === 1 ? '1 page' : `${pages} pages`}</span>}
              <StatusBadge doc={doc} />
            </div>
            {doc.status === 'annotating' && doc.annotateProgress && (
              <TimedProgress
                label="Annotating"
                startedAt={doc.annotateProgress.startedAt}
                limitS={doc.annotateProgress.limitS}
                done={doc.annotateProgress.done}
                total={doc.annotateProgress.total}
              />
            )}
            <div className="doc-organism-line">
              <span className="doc-organism-name" title="Genes/proteins are recognised for this organism">
                {organismLabel(doc)}
              </span>
              <button
                type="button"
                className="btn btn-link"
                onClick={() => onChangeOrganism(doc.info.id)}
                aria-label={`Change the organism of ${doc.info.name} and annotate it again`}
              >
                Change
              </button>
              {onDuplicate && doc.pageTexts && (
                <button
                  type="button"
                  className="btn btn-link"
                  onClick={() => onDuplicate(doc.info.id)}
                  title="Open a copy of this document annotated with another organism, to compare the results side by side"
                  aria-label={`Copy ${doc.info.name} to annotate it with another organism`}
                >
                  Compare…
                </button>
              )}
            </div>
            {doc.status === 'error' &&
              (doc.pageTexts ? (
                <div className="doc-error" role="alert">
                  <span>{doc.error ?? 'Annotation failed.'}</span>
                  <button type="button" className="btn btn-link" onClick={() => onRetry(doc.info.id)}>
                    Retry
                  </button>
                </div>
              ) : (
                // The PDF itself could not be shown (e.g. it was deleted on the server after the retention period).
                <div className="doc-error" role="alert">
                  <span>{doc.error ?? 'The document could not be displayed.'}</span>
                  <span className="doc-error-hint">
                    <button type="button" className="btn btn-link" onClick={() => onRetry(doc.info.id)}>
                      Retry
                    </button>{' '}
                    or{' '}
                    <button type="button" className="btn btn-link" onClick={() => onRemove(doc.info.id)}>
                      remove it
                    </button>{' '}
                    and add the file again.
                  </span>
                </div>
              ))}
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
            {u.size > 0 && <span>{formatBytes(u.size)}</span>}
            {u.status === 'queued' && <span className="badge badge-ready">Waiting…</span>}
            {u.status === 'uploading' && (
              <span className="badge badge-annotating">
                <span className="spinner" aria-hidden="true" />
                {u.example ? 'Opening example…' : u.kind ? 'Fetching and converting…' : 'Uploading and converting…'}
              </span>
            )}
            {u.status === 'error' && (
              <span className="badge badge-error">
                {u.example ? 'Example not opened' : u.kind === 'article' ? 'Article not added' : 'Upload failed'}
              </span>
            )}
          </div>
          {u.status === 'uploading' &&
            (u.convertingSince !== undefined ? (
              <TimedProgress
                label={u.example ? 'Opening' : 'Converting'}
                startedAt={u.convertingSince}
                limitS={u.convertLimitS ?? 120}
              />
            ) : (
              <ProgressBar
                value={u.sent ?? null}
                label={`${u.example ? 'Opening' : 'Uploading'} ${u.name}`}
                detail={u.sent !== undefined ? `Uploading ${Math.floor(u.sent * 100)}%` : undefined}
              />
            ))}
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
