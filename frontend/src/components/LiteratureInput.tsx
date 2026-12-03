// "From the literature": search PubMed or PubMed Central with an Entrez query and pick ONE article from the results,
// or enter one PubMed ID, PMC ID or DOI. The chosen article is previewed (title, authors, journal, year, abstract,
// full text or not) before it is added and its organism is asked. Open-access articles arrive in full (Europe PMC),
// others as title and abstract.
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { previewLiterature, searchEntrez, type ArticlePreview, type EntrezResult } from '../api'
import type { AppConfig } from '../types'
import { errorMessage } from './files'
import { ProgressBar } from './Progress'
import { stopDrag, useModal } from './useModal'

interface LiteratureInputProps {
  config: AppConfig | null
  count: number
  /** Adds the article as a document (false: cancelled); rejects with a readable message on failure. */
  onAdd: (articles: ArticlePreview[]) => Promise<boolean>
}

type Mode = 'pubmed' | 'pmc' | 'id'
const MODES: { value: Mode; label: string; placeholder: string; examples: { label: string; value: string }[] }[] = [
  {
    value: 'pubmed',
    label: 'PubMed',
    placeholder: 'Entrez query, e.g. TP53[ti] AND MDM2[ti] AND 2020:2024[dp]',
    examples: [
      { label: 'TP53[ti] AND MDM2[ti] AND 2020:2024[dp]', value: 'TP53[ti] AND MDM2[ti] AND 2020:2024[dp]' },
      { label: 'aspirin[ti] AND colorectal cancer[ti]', value: 'aspirin[ti] AND colorectal cancer[ti]' },
    ],
  },
  {
    value: 'pmc',
    label: 'PMC',
    placeholder: 'Entrez query, e.g. nicotinamide riboside AND open access[filter]',
    examples: [{ label: 'nicotinamide riboside NRK1 AND open access[filter]', value: 'nicotinamide riboside NRK1 AND open access[filter]' }],
  },
  {
    value: 'id',
    label: 'ID / DOI',
    placeholder: 'One PubMed ID, PMC ID or DOI',
    examples: [
      { label: 'PubMed ID 28630039', value: '28630039' },
      { label: 'PubMed ID 27725675', value: '27725675' },
      { label: 'PMC ID PMC5476803', value: 'PMC5476803' },
      { label: 'DOI 10.1038/ncomms15794', value: '10.1038/ncomms15794' },
    ],
  },
]

function articleLink(a: { pmid: string | null; pmcid: string | null; doi: string | null }): string {
  if (a.pmcid) return `https://pmc.ncbi.nlm.nih.gov/articles/${a.pmcid}/`
  if (a.pmid) return `https://pubmed.ncbi.nlm.nih.gov/${a.pmid}/`
  return `https://doi.org/${a.doi}`
}

function Preview({ a, expanded = false }: { a: ArticlePreview; expanded?: boolean }) {
  const [open, setOpen] = useState(expanded)
  const long = a.abstract.length > 320
  const shown = long && !open ? `${a.abstract.slice(0, 320).trimEnd()}…` : a.abstract
  return (
    <article className="lit-result" aria-label="Article preview">
      <h4 className="lit-result-title">{a.title}</h4>
      <p className="lit-result-meta">{[a.authors, a.journal, a.year].filter(Boolean).join(' · ')}</p>
      <p className="lit-result-ids">
        {a.pmid && <span className="lit-badge lit-pubmed">PMID {a.pmid}</span>}
        {a.pmcid && <span className="lit-badge lit-pmc">{a.pmcid}</span>}
        <span className={`lit-access${a.openAccess ? ' is-full' : ''}`}>{a.openAccess ? 'Full text' : 'Title and abstract only'}</span>
        <a href={articleLink(a)} target="_blank" rel="noopener noreferrer">
          Open<span className="visually-hidden"> the article (opens in a new tab)</span>
        </a>
      </p>
      {a.abstract ? (
        <p className="lit-result-abstract">
          {shown}{' '}
          {long && (
            <button type="button" className="btn-link" onClick={() => setOpen((v) => !v)}>
              {open ? 'Less' : 'More'}
            </button>
          )}
        </p>
      ) : (
        <p className="lit-result-abstract muted">No abstract available.</p>
      )}
    </article>
  )
}

/** The large view's dialog box (focus kept inside; Escape closes it unless another dialog is on top). */
function LargeView({ onClose, children }: { onClose: () => void; children: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  useModal(box, onClose, 'textarea')
  return (
    <div className="modal lit-dialog" role="dialog" aria-modal="true" aria-label="Search the literature" ref={box}>
      {children}
    </div>
  )
}

export default function LiteratureInput({ config, count, onAdd }: LiteratureInputProps) {
  const inputId = useId()
  const groupName = useId()
  const [mode, setMode] = useState<Mode>('pubmed')
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState<'search' | 'preview' | 'add' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [results, setResults] = useState<{ count: number; start: number; term: string; db: 'pubmed' | 'pmc'; items: EntrezResult[] } | null>(null)
  const [picked, setPicked] = useState<string | null>(null)
  const [article, setArticle] = useState<ArticlePreview | null>(null)
  const full = !!config && count >= config.maxFiles
  const current = MODES.find((m) => m.value === mode)!
  /** The search is shown in a large pop-up: a multi-line query, the results next to the preview. */
  const [large, setLarge] = useState(false)
  const closeLarge = useCallback(() => setLarge(false), [])
  // Picking a result previews it after a short pause, so that moving through the list with the arrow keys
  // does not fetch every article on the way.
  useEffect(() => {
    if (!picked) return
    const t = window.setTimeout(() => void preview(picked), 350)
    return () => window.clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [picked])

  const preview = async (id: string) => {
    setBusy('preview')
    setError(null)
    setArticle(null)
    try {
      setArticle(await previewLiterature(id))
    } catch (e) {
      setError(errorMessage(e))
      setPicked(null) // so that the same result can be picked again
    } finally {
      setBusy(null)
    }
  }

  const search = async (start = 0, term = value.trim(), db = mode as 'pubmed' | 'pmc') => {
    if (!term || !config) return
    setBusy('search')
    setError(null)
    setArticle(null)
    setPicked(null)
    try {
      const res = await searchEntrez(db, term, start)
      setResults({ count: res.count, start: res.start, term, db, items: res.results })
      if (res.results.length === 0) setError('No articles match this search.')
    } catch (e) {
      setResults(null)
      setError(errorMessage(e))
    } finally {
      setBusy(null)
    }
  }

  const submit = () => {
    const v = value.trim()
    if (!v) return
    // Results and previews open in the pop-up, where there is room for them.
    setLarge(true)
    if (mode === 'id') void preview(v)
    else void search(0)
  }

  const add = async () => {
    if (!article) return
    setBusy('add')
    setError(null)
    try {
      setLarge(false)
      if (await onAdd([article])) {
        setArticle(null)
        setPicked(null)
        if (mode === 'id') setValue('')
      }
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(null)
    }
  }

  const content = (
    <>
      <div className="lit-modes" role="radiogroup" aria-label="Find the article in">
        {MODES.map((m) => (
          <button
            key={m.value}
            type="button"
            role="radio"
            aria-checked={mode === m.value}
            className={mode === m.value ? 'is-on' : ''}
            disabled={busy !== null}
            onClick={() => {
              setMode(m.value)
              setResults(null)
              setArticle(null)
              setPicked(null)
              setError(null)
            }}
          >
            {m.label}
          </button>
        ))}
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
      >
        <label htmlFor={inputId} className="field-label">
          From the literature
        </label>
        <div className="literature-row">
          {large ? (
            <textarea
              id={inputId}
              className="input lit-query"
              rows={3}
              value={value}
              onChange={(e) => setValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  submit()
                }
              }}
              placeholder={current.placeholder}
              maxLength={1000}
              disabled={busy !== null}
              aria-describedby={`${inputId}-hint`}
              autoFocus
            />
          ) : (
            <input
              id={inputId}
              className="input"
              value={value}
              onChange={(e) => setValue(e.target.value)}
              placeholder={current.placeholder}
              maxLength={1000}
              disabled={busy !== null}
              aria-describedby={`${inputId}-hint`}
            />
          )}
          <button type="submit" className="btn btn-secondary" disabled={busy !== null || !value.trim() || !config}>
            {busy === 'search' || busy === 'preview' ? <span className="spinner" aria-hidden="true" /> : mode === 'id' ? 'Preview' : 'Search'}
          </button>
        </div>
        <p id={`${inputId}-hint`} className="hint">
          e.g.{' '}
          {current.examples.map((ex, i) => (
            <span key={ex.value}>
              {i > 0 && ' · '}
              <button type="button" className="btn-link" onClick={() => setValue(ex.value)}>
                {ex.label}
              </button>
            </span>
          ))}
          {mode === 'id'
            ? '. One article at a time.'
            : '. Entrez syntax: [ti] title, [au] author, [dp] date, AND/OR/NOT. Pick one article from the results.'}
        </p>
      </form>
      {busy === 'search' && <ProgressBar value={null} label={`Searching ${current.label}`} detail={`Searching ${current.label}…`} />}
      {busy === 'preview' && <ProgressBar value={null} label="Looking up the article" detail="Looking up the article in Europe PMC…" />}
      {error && (
        <p className="notice notice-error" role="alert">
          {error}
        </p>
      )}

      {large && (
      <div className={`lit-columns${results && results.items.length > 0 ? '' : ' is-single'}`}>
      {results && results.items.length > 0 && (
        <fieldset className="lit-list">
          <legend className="hint">
            {results.count.toLocaleString()} article{results.count === 1 ? '' : 's'} in {results.db === 'pmc' ? 'PMC' : 'PubMed'}; showing{' '}
            {results.start + 1}–{results.start + results.items.length}. Choose one:
          </legend>
          <ul>
            {results.items.map((r) => (
              <li key={r.id} className={picked === r.id ? 'is-picked' : ''}>
                <label>
                  <input
                    type="radio"
                    name={groupName}
                    checked={picked === r.id}
                    onChange={() => setPicked(r.id)}
                    disabled={busy === 'search' || busy === 'add'}
                  />
                  <span>
                    <span className="lit-list-title">{r.title}</span>
                    <span className="lit-list-meta">
                      {[r.authors, r.journal, r.year].filter(Boolean).join(' · ')}
                      {r.pmcid ? ` · ${r.pmcid}` : r.pmid ? ` · PMID ${r.pmid}` : ''}
                    </span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
          <div className="row gap-sm">
            <button
              type="button"
              className="btn btn-secondary btn-small-text"
              disabled={busy !== null || results.start === 0}
              onClick={() => void search(Math.max(0, results.start - 10), results.term, results.db)}
            >
              ‹ Previous
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-small-text"
              disabled={busy !== null || results.start + results.items.length >= Math.min(results.count, 1000)}
              onClick={() => void search(results.start + 10, results.term, results.db)}
            >
              Next ›
            </button>
          </div>
        </fieldset>
      )}

      {article && (
        <div className="lit-results">
          <Preview key={article.id} a={article} expanded />
          <div className="row gap-sm">
            <button type="button" className="btn btn-primary" onClick={() => void add()} disabled={busy !== null || full}>
              {busy === 'add' ? 'Adding…' : 'Add this article…'}
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => {
                setArticle(null)
                setPicked(null)
              }}
              disabled={busy !== null}
            >
              {results ? 'Close the preview' : 'Not this one'}
            </button>
          </div>
        </div>
      )}
      </div>
      )}
    </>
  )

  if (!large) {
    return (
      <div className="literature">
        <button type="button" className="btn btn-link lit-large-open" onClick={() => setLarge(true)}>
          Open the large search view
        </button>
        {content}
        {(results || article) && (
          <p className="notice notice-info lit-ready">
            {article ? 'An article preview is ready.' : `${results!.items.length} results are ready.`}{' '}
            <button type="button" className="btn-link" onClick={() => setLarge(true)}>
              Show them
            </button>
          </p>
        )}
      </div>
    )
  }
  return (
    <div className="literature">
      <p className="hint">
        The search is open in the large view.
      </p>
      {createPortal(
        <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && closeLarge()} {...stopDrag}>
          <LargeView onClose={closeLarge}>
            <div className="text-editor-head">
              <h2>From the literature</h2>
              <button type="button" className="btn-icon" onClick={closeLarge} aria-label="Close the large search view">
                ×
              </button>
            </div>
            <div className="literature">{content}</div>
          </LargeView>
        </div>,
        document.body,
      )}
    </div>
  )
}
