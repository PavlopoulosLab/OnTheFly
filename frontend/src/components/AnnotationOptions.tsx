import type { CategoryKey, Organism } from '../types'
import CategoryOptions from './CategoryOptions'
import OrganismSelect from './OrganismSelect'

interface AnnotationOptionsProps {
  organisms: Organism[]
  organismsError: string | null
  taxid: number
  onTaxid: (taxid: number) => void
  categories: CategoryKey[]
  onCategories: (categories: CategoryKey[]) => void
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
  pendingCount,
  staleCount,
  onAnnotate,
}: AnnotationOptionsProps) {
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
