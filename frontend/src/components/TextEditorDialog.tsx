// A large pop-up text editor for inputs that are too small where they sit (pasted text, custom terms). It edits the
// same value as the small box. Rendered on the page itself (a portal): inside a card or panel with a transform, a
// fixed pop-up would stay within that element. Escape or a click outside closes it.
import { useId, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { stopDrag, useModal } from './useModal'

interface TextEditorDialogProps {
  title: string
  value: string
  onChange: (value: string) => void
  onClose: () => void
  placeholder?: string
  /** Line under the text box, e.g. "107 words · 736 B". */
  status?: ReactNode
  /** Fields between the status line and the buttons (e.g. a name). */
  children?: ReactNode
  /** Buttons before "Done" (e.g. Load example, Clear). */
  actions?: ReactNode
  /** The main button, after "Done" (e.g. Add text). */
  primary?: ReactNode
  spellCheck?: boolean
  className?: string
}

export default function TextEditorDialog({
  title,
  value,
  onChange,
  onClose,
  placeholder,
  status,
  children,
  actions,
  primary,
  spellCheck,
  className,
}: TextEditorDialogProps) {
  const titleId = useId()
  const textId = useId()
  const box = useRef<HTMLTextAreaElement>(null)
  const dialog = useRef<HTMLDivElement>(null)
  useModal(dialog, onClose, 'textarea')
  return createPortal(
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()} {...stopDrag}>
      <div className={`modal text-editor-dialog ${className ?? ''}`} role="dialog" aria-modal="true" aria-labelledby={titleId} ref={dialog}>
        <div className="text-editor-head">
          <h2 id={titleId}>{title}</h2>
          <button type="button" className="btn-icon" onClick={onClose} aria-label={`Close the large editor (${title})`}>
            ×
          </button>
        </div>
        <label htmlFor={textId} className="visually-hidden">
          {title}
        </label>
        <textarea
          id={textId}
          ref={box}
          className="textarea text-editor-text"
          value={value}
          placeholder={placeholder}
          onChange={(e) => onChange(e.target.value)}
          spellCheck={spellCheck}
        />
        {status && <p className="hint text-editor-status">{status}</p>}
        {children}
        <div className="modal-actions">
          {actions}
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Done
          </button>
          {primary}
        </div>
      </div>
    </div>,
    document.body,
  )
}

/** The expand icon used on small text boxes that open the large editor. */
export function ExpandButton({ onClick, label }: { onClick: () => void; label: string }) {
  return (
    <button type="button" className="paste-expand" onClick={onClick} title="Open a large editor" aria-label={label}>
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7" />
      </svg>
    </button>
  )
}
