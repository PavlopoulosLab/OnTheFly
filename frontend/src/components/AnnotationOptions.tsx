import { useCallback, useState } from 'react'
import type { CategoryKey, Organism } from '../types'
import CategoryOptions from './CategoryOptions'
import OrganismSelect from './OrganismSelect'
import TextEditorDialog, { ExpandButton } from './TextEditorDialog'

interface AnnotationOptionsProps {
  organisms: Organism[]
  organismsError: string | null
  taxid: number
  onTaxid: (taxid: number) => void
  categories: CategoryKey[]
  onCategories: (categories: CategoryKey[]) => void
  /** The user's own terms, one per line (matched in their own "Custom term" category). */
  customTermsText: string
  onCustomTermsText: (text: string) => void
  customTermCount: number
  /** Documents whose annotation is missing, failed or used other settings. */
  pendingCount: number
  /** Documents already annotated with different settings (drives the "Re-annotate" wording). */
  staleCount: number
  onAnnotate: () => void
}

export default function AnnotationOptions({
  organisms,
  organismsError,
  taxid,
  onTaxid,
  categories,
  onCategories,
  customTermsText,
  onCustomTermsText,
  customTermCount,
  pendingCount,
  staleCount,
  onAnnotate,
}: AnnotationOptionsProps) {
  /** The large editor for the custom terms is open. */
  const [termsOpen, setTermsOpen] = useState(false)
  const closeTerms = useCallback(() => setTermsOpen(false), [])
  const canRun = pendingCount > 0 && categories.length > 0
  const docs = (n: number) => (n === 1 ? '1 document' : `${n} documents`)

  return (
    <div className="options">
      <OrganismSelect
        organisms={organisms}
        value={taxid}
        onChange={onTaxid}
        label={
          <>
            Default organism <span className="field-hint">(for new documents; each document has its own)</span>
          </>
        }
      />
      {organismsError && (
        <p className="notice notice-warn">
          The organism list could not be loaded ({organismsError}). You can still type a numeric NCBI taxonomy id.
        </p>
      )}
      <CategoryOptions value={categories} onChange={onCategories} />
      <details className="custom-terms" open={customTermCount > 0 || undefined}>
        <summary>
          Custom terms{' '}
          <span className="field-hint">
            ({customTermCount > 0 ? `${customTermCount} ${customTermCount === 1 ? 'term' : 'terms'}` : 'your own list'})
          </span>
        </summary>
        <div className="paste-box">
          <textarea
            className="input"
            rows={5}
            value={customTermsText}
            onChange={(e) => onCustomTermsText(e.target.value)}
            placeholder={'One term per line, e.g.\nMyGene1\ncell senescence\n# lines starting with # are ignored'}
            aria-label="Custom terms, one per line"
            spellCheck={false}
          />
          <ExpandButton onClick={() => setTermsOpen(true)} label="Open a large editor for the custom terms" />
        </div>
        <button type="button" className="btn btn-link" onClick={() => setTermsOpen(true)}>
          Edit in a large editor
        </button>
        {termsOpen && (
          <TextEditorDialog
            title="Custom terms"
            className="terms-dialog"
            value={customTermsText}
            onChange={onCustomTermsText}
            onClose={closeTerms}
            spellCheck={false}
            placeholder={'One term per line, e.g.\nMyGene1\ncell senescence\n# lines starting with # are ignored'}
            status={
              <span className="terms-dialog-count">
                {customTermCount.toLocaleString()} {customTermCount === 1 ? 'term' : 'terms'} (one per line; lines starting with # are
                ignored). Paste a gene panel or any list; click <em>Re-annotate</em> afterwards.
              </span>
            }
            actions={
              <button type="button" className="btn btn-secondary" onClick={() => onCustomTermsText('')} disabled={!customTermsText}>
                Clear
              </button>
            }
          />
        )}
        <p className="hint">
          Highlighted as <em>Custom term</em> (whole words, any letter case), listed in their own tab and counted in the
          statistics. Tick <em>Custom term</em> above to use them; after changing the list, click{' '}
          <em>Re-annotate</em>. Remembered in this browser.
        </p>
        {customTermCount > 0 && !categories.includes('custom') && (
          <p className="notice notice-warn">Tick “Custom term” among the entity types to highlight these terms.</p>
        )}
      </details>
      <div className="options-action">
        <button type="button" className={`btn ${canRun ? 'btn-primary' : 'btn-secondary'} btn-block`} onClick={onAnnotate} disabled={!canRun}>
          {staleCount > 0 ? `Re-annotate ${docs(pendingCount)}` : pendingCount > 0 ? `Annotate ${docs(pendingCount)}` : 'Annotate'}
        </button>
        <p className="hint" aria-live="polite">
          {staleCount > 0
            ? 'The options changed since the documents were annotated.'
            : 'Documents are annotated automatically when they are loaded.'}
        </p>
      </div>
    </div>
  )
}
