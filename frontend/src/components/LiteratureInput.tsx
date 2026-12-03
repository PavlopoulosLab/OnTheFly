// "From the literature": open an article by PubMed ID, PMC ID or DOI (fetched from Europe PMC by the server:
// the full text when it is open access, otherwise the title and abstract).
import { useId, useState } from 'react'
import type { AppConfig } from '../types'
import { errorMessage } from './files'

interface LiteratureInputProps {
  config: AppConfig | null
  count: number
  /** Fetches the article as a new document (false: cancelled); rejects with a readable message on failure. */
  onFetch: (id: string) => Promise<boolean>
}

export default function LiteratureInput({ config, count, onFetch }: LiteratureInputProps) {
  const inputId = useId()
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const full = !!config && count >= config.maxFiles

  const submit = async () => {
    const id = value.trim()
    if (!id || !config) return
    setBusy(true)
    setError(null)
    try {
      if (await onFetch(id)) setValue('')
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form
      className="literature"
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
    >
      <label htmlFor={inputId} className="field-label">
        From the literature
      </label>
      <div className="literature-row">
        <input
          id={inputId}
          className="input"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder="PubMed ID, PMC ID or DOI"
          maxLength={300}
          disabled={busy}
          aria-describedby={`${inputId}-hint`}
        />
        <button type="submit" className="btn btn-secondary" disabled={busy || !value.trim() || !config || full}>
          {busy ? <span className="spinner" aria-hidden="true" /> : 'Fetch'}
        </button>
      </div>
      <p id={`${inputId}-hint`} className="hint">
        e.g. <button type="button" className="btn-link" onClick={() => setValue('PMC5476803')}>PMC5476803</button>,{' '}
        <button type="button" className="btn-link" onClick={() => setValue('28630039')}>28630039</button> or a DOI. Open-access
        articles arrive in full from Europe PMC, others as title and abstract.
      </p>
      {error && (
        <p className="notice notice-error" role="alert">
          {error}
        </p>
      )}
    </form>
  )
}
