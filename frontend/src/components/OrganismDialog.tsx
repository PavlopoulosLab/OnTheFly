import { useId, useRef, useState } from 'react'
import { useModal } from './useModal'
import type { Organism } from '../types'
import { organismName } from './docState'
import OrganismSelect from './OrganismSelect'

export interface OrganismRequest {
  /** What is being added or changed, one item per document. */
  items: { key: string; name: string }[]
  /** Organism preselected for every item. */
  initial: number
  /** "add": new documents; "change": re-annotate existing documents. */
  mode: 'add' | 'change'
}

interface Props {
  request: OrganismRequest
  organisms: Organism[]
  /** Organism per item key. */
  onConfirm: (choice: Record<string, number>) => void
  onCancel: () => void
}

/**
 * Asks which organism the documents are about, before they are annotated: genes and proteins are recognised for
 * that organism (other entity types do not depend on it). One choice for all documents, or one per document.
 */
export default function OrganismDialog({ request, organisms, onConfirm, onCancel }: Props) {
  const titleId = useId()
  const [all, setAll] = useState(request.initial)
  const [perItem, setPerItem] = useState<Record<string, number>>({})
  const [individually, setIndividually] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const many = request.items.length > 1

  // Focus inside the dialog, Tab kept in it, Escape cancels (only this dialog when it opened over another one).
  useModal(box, onCancel, 'input, button')

  const confirm = () => {
    const choice: Record<string, number> = {}
    for (const it of request.items) choice[it.key] = individually ? perItem[it.key] ?? all : all
    onConfirm(choice)
  }

  const verb = request.mode === 'add' ? (many ? `Add ${request.items.length} documents` : 'Add document') : 'Re-annotate'
  const target = organisms.find((o) => o.taxid === all)

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onCancel()}>
      <div className={`modal organism-dialog${many && individually ? ' is-wide' : ''}`} role="dialog" aria-modal="true" aria-labelledby={titleId} ref={box}>
        <h2 id={titleId}>{request.mode === 'add' ? 'Which organism are these documents about?' : 'Change the organism'}</h2>
        <p className="modal-lead">
          Genes and proteins are recognised for the chosen organism (as in EXTRACT); chemicals, diseases, tissues and
          the other entity types do not depend on it. {request.mode === 'change' && 'The document is annotated again.'}
        </p>
        {/* With a choice per document, the rows below already list the documents. */}
        {request.mode === 'add' && !(many && individually) && (
          <ul className={`organism-dialog-files${request.items.length > 6 ? ' is-long' : ''}`} aria-label={`${request.items.length} documents`}>
            {request.items.map((it) => (
              <li key={it.key} title={it.name}>
                {it.name}
              </li>
            ))}
          </ul>
        )}
        <OrganismSelect
          organisms={organisms}
          value={all}
          onChange={setAll}
          label={many && individually ? 'Organism of the other documents' : 'Organism'}
        />
        {target && !target.inFlame && (
          <p className="notice notice-warn">Flame 3.0 does not support this organism: its genes can be annotated but not sent to Flame.</p>
        )}
        {many && (
          <label className="check-row">
            <input type="checkbox" checked={individually} onChange={(e) => setIndividually(e.target.checked)} />
            Choose the organism for each document separately
          </label>
        )}
        {many && individually && (
          <div className="organism-dialog-each">
            {request.items.map((it) => (
              <div key={it.key} className="organism-dialog-row">
                <span className="organism-dialog-name" title={it.name}>
                  {it.name}
                </span>
                <OrganismSelect
                  organisms={organisms}
                  value={perItem[it.key] ?? all}
                  onChange={(t) => setPerItem((p) => ({ ...p, [it.key]: t }))}
                  label={<span className="visually-hidden">Organism of {it.name}</span>}
                />
              </div>
            ))}
          </div>
        )}
        <div className="modal-actions">
          <button type="button" className="btn btn-secondary" onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary" onClick={confirm}>
            {verb}
            {!individually && ` · ${organismName(organisms, all)}`}
          </button>
        </div>
      </div>
    </div>
  )
}
