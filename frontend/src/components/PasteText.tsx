import { useId, useMemo, useState } from 'react'
import type { AppConfig } from '../types'
import { errorMessage, utf8Bytes } from './files'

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

  const full = !!config && count >= config.maxFiles
  const bytes = useMemo(() => utf8Bytes(text), [text])
  const tooLarge = !!config && bytes > config.maxFileMB * 1024 * 1024

  const submit = async () => {
    if (!text.trim() || !config) return
    setBusy(true)
    setError(null)
    try {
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

  return (
    <div className="paste">
      <label htmlFor={textId} className="field-label">
        Paste text
      </label>
      <textarea
        id={textId}
        className="textarea"
        rows={5}
        value={text}
        placeholder="Write or paste a text here, or load the example."
        onChange={(e) => setText(e.target.value)}
        aria-invalid={tooLarge || undefined}
      />
      <input
        type="text"
        className="input input-sm"
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder="Name (optional)"
        aria-label="Name of the pasted text (optional)"
        maxLength={120}
      />
      <div className="row gap-sm">
        <button type="button" className="btn btn-secondary" onClick={() => setText(EXAMPLE_TEXT)} disabled={busy}>
          Load example
        </button>
        <button
          type="button"
          className="btn btn-primary"
          onClick={submit}
          disabled={!config || busy || full || tooLarge || !text.trim()}
        >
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
    </div>
  )
}
