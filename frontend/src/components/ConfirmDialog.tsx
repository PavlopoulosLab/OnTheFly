// A small yes/no dialog (e.g. "Close this document?"). Escape or a click outside answers No.
import { useId, useRef } from 'react'
import { useModal } from './useModal'

export interface ConfirmRequest {
  title: string
  message: string
  yes: string
  no?: string
  resolve: (yes: boolean) => void
}

export default function ConfirmDialog({ request, onAnswer }: { request: ConfirmRequest; onAnswer: (yes: boolean) => void }) {
  const titleId = useId()
  const messageId = useId()
  const box = useRef<HTMLDivElement>(null)
  // "No" gets the focus first, so that Enter does not close a document by accident.
  useModal(box, () => onAnswer(false), '.btn-secondary')
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onAnswer(false)}>
      <div className="modal confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={messageId} ref={box}>
        <h2 id={titleId}>{request.title}</h2>
        <p className="modal-lead" id={messageId}>
          {request.message}
        </p>
        <div className="modal-actions">
          <button type="button" className="btn btn-secondary" onClick={() => onAnswer(false)}>
            {request.no ?? 'No'}
          </button>
          <button type="button" className="btn btn-danger" onClick={() => onAnswer(true)}>
            {request.yes}
          </button>
        </div>
      </div>
    </div>
  )
}
