import SendToFlame from '../flame/SendToFlame'
import EntityTable from '../tables/EntityTable'
import type { Mention } from '../tables/grouping'
import type { AppConfig, LoadedDocument, Organism, ProteinInfo, SelectionProps } from '../types'

export type EntityScope = 'document' | 'all'

interface EntityPanelProps extends SelectionProps {
  docs: LoadedDocument[]
  activeDocId: string | null
  scope: EntityScope
  onScope: (scope: EntityScope) => void
  proteinInfo: Record<string, ProteinInfo>
  onFocusMention: (m: Mention) => void
  organisms: Organism[]
  config: AppConfig | null
}

/** Right-hand panel: scope toggle, entity table and the "Send to Flame" panel. */
export default function EntityPanel({
  docs,
  activeDocId,
  scope,
  onScope,
  selected,
  onSelect,
  proteinInfo,
  onFocusMention,
  organisms,
  config,
}: EntityPanelProps) {
  const annotated = docs.filter((d) => d.annotation)
  const activeDoc = docs.find((d) => d.info.id === activeDocId)
  // With a single document the scope makes no difference; show it without the Documents column.
  const effectiveScope: EntityScope = (scope === 'document' || docs.length === 1) && activeDoc ? 'document' : 'all'
  const scopeDocId = effectiveScope === 'document' ? activeDocId : null
  const anyAnnotating = docs.some((d) => d.status === 'annotating' || (d.status === 'ready' && !d.pageTexts))

  return (
    <div className="entity-panel-inner">
      <div className="panel-head">
        <h2 className="panel-title">Entities</h2>
        {docs.length > 1 && (
          <div className="segmented" role="radiogroup" aria-label="Show entities of">
            <label className={effectiveScope === 'document' ? 'is-checked' : ''}>
              <input
                type="radio"
                name="entity-scope"
                checked={effectiveScope === 'document'}
                onChange={() => onScope('document')}
                disabled={!activeDoc}
              />
              This document
            </label>
            <label className={effectiveScope === 'all' ? 'is-checked' : ''}>
              <input type="radio" name="entity-scope" checked={effectiveScope === 'all'} onChange={() => onScope('all')} />
              All documents
            </label>
          </div>
        )}
      </div>

      {annotated.length === 0 ? (
        <div className="empty-state compact">
          {anyAnnotating ? (
            <p>
              <span className="spinner" aria-hidden="true" /> Annotating… the entities will appear here.
            </p>
          ) : (
            <p>Genes, chemicals, diseases and the other entities found in your documents will be listed here.</p>
          )}
        </div>
      ) : (
        <>
          {effectiveScope === 'document' && activeDoc && !activeDoc.annotation ? (
            <div className="empty-state compact">
              <p>
                {activeDoc.status === 'error'
                  ? 'This document could not be annotated.'
                  : 'This document is not annotated yet.'}{' '}
                <button type="button" className="btn btn-link" onClick={() => onScope('all')}>
                  Show all documents
                </button>
              </p>
            </div>
          ) : (
            <EntityTable
              docs={docs}
              scopeDocId={scopeDocId}
              proteinInfo={proteinInfo}
              onFocusMention={onFocusMention}
              selected={selected}
              onSelect={onSelect}
            />
          )}
          <SendToFlame docs={docs} selected={selected} proteinInfo={proteinInfo} organisms={organisms} config={config} />
        </>
      )}
    </div>
  )
}
