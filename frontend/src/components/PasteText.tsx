import { useCallback, useId, useMemo, useState } from 'react'
import type { AppConfig } from '../types'
import { errorMessage, formatBytes, utf8Bytes } from './files'
import TextEditorDialog, { ExpandButton } from './TextEditorDialog'

/** The example text of OnTheFly 2.0 (global.R, txt_example). */
export const EXAMPLE_TEXT =
  'The combined treatment of aspirin and cisplatin suppressed the expression of the anti-apoptotic protein Bcl-2 and the EMT-related proteins, up-regulated the levels of the cleaved PARP and Bax, and blocked the PI3K/AKT and RAF-MEK-ERK signaling pathway. In addition, we demonstrated that the enhanced effect of aspirin on the cisplatin-induced inhibition of tumor cell growth was also mediated through the suppression of the binding activity of NF-κB to the COX-2 promoter. The combination of aspirin and cisplatin effectively attenuated the translocation of NF-κB p65/p50 from the cytoplasm to the nucleus, and abrogated the binding of NF-κB p65/p50 to the COX-2 promoter, thereby down-regulating COX-2 expression and PGE2 synthesis.'

interface PasteTextProps {
  config: AppConfig | null
  count: number
  /** Creates a document from the text (false: cancelled, keep the text); rejects with a readable message on failure. */
  onAdd: (text: string, name?: string) => Promise<boolean>
}

export default function PasteText({ config, count, onAdd }: PasteTextProps) {
  const textId = useId()
  const [text, setText] = useState('')
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** The large editor (a pop-up) is open; it edits the same text. */
  const [expanded, setExpanded] = useState(false)
  const close = useCallback(() => setExpanded(false), [])

  const full = !!config && count >= config.maxFiles
  const bytes = useMemo(() => utf8Bytes(text), [text])
  const tooLarge = !!config && bytes > config.maxFileMB * 1024 * 1024
  const words = useMemo(() => (text.trim() ? text.trim().split(/\s+/).length : 0), [text])

  const submit = async () => {
    if (!text.trim() || !config) return
    setBusy(true)
    setError(null)
    try {
      setExpanded(false)
      if (await onAdd(text, name.trim() || undefined)) {
        setText('')
        setName('')
      }
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const canAdd = !!config && !busy && !full && !tooLarge && !!text.trim()
  const nameInput = (
    <input
      type="text"
      className="input input-sm"
      value={name}
      onChange={(e) => setName(e.target.value)}
      placeholder="Name (optional)"
      aria-label="Name of the pasted text (optional)"
      maxLength={120}
    />
  )

  return (
    <div className="paste">
      <label htmlFor={textId} className="field-label">
        Paste text
      </label>
      <div className="paste-box">
        <textarea
          id={textId}
          className="textarea"
          rows={5}
          value={text}
          placeholder="Write or paste a text here, or load the example."
          onChange={(e) => setText(e.target.value)}
          aria-invalid={tooLarge || undefined}
        />
        <ExpandButton onClick={() => setExpanded(true)} label="Open a large editor for the text" />
      </div>
      {nameInput}
      <div className="row gap-sm">
        <button type="button" className="btn btn-secondary" onClick={() => setText(EXAMPLE_TEXT)} disabled={busy}>
          Load example
        </button>
        <button type="button" className="btn btn-secondary" onClick={() => setExpanded(true)} disabled={busy}>
          Large editor
        </button>
        <button type="button" className="btn btn-primary" onClick={submit} disabled={!canAdd}>
          {busy ? 'Adding…' : 'Add text'}
        </button>
      </div>
      {tooLarge && (
        <p className="notice notice-error" role="alert">
          The text is larger than {config?.maxFileMB} MB.
        </p>
      )}
      {error && (
        <p className="notice notice-error" role="alert">
          {error}
        </p>
      )}

      {expanded && (
        <TextEditorDialog
          title="Paste text"
          className="paste-dialog"
          value={text}
          onChange={setText}
          onClose={close}
          placeholder="Write or paste a text here: an abstract, a paragraph of a paper, a list of genes…"
          status={
            <span className="paste-dialog-count">
              {words.toLocaleString()} word{words === 1 ? '' : 's'} · {formatBytes(bytes)}
              {config ? ` (limit ${config.maxFileMB} MB)` : ''}
              {tooLarge && <strong> — too large</strong>}
            </span>
          }
          primary={
            <button type="button" className="btn btn-primary" onClick={submit} disabled={!canAdd}>
              Add text
            </button>
          }
          actions={
            <>
              <button type="button" className="btn btn-secondary" onClick={() => setText(EXAMPLE_TEXT)} disabled={busy}>
                Load example
              </button>
              <button type="button" className="btn btn-secondary" onClick={() => setText('')} disabled={busy || !text}>
                Clear
              </button>
            </>
          }
        >
          {nameInput}
        </TextEditorDialog>
      )}
    </div>
  )
}
