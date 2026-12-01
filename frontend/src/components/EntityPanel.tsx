import SendToFlame from '../flame/SendToFlame'
import EntityTable from '../tables/EntityTable'
import type { Mention } from '../tables/grouping'
import type { AppConfig, DocumentSection, LoadedDocument, Organism, ProteinInfo, SelectionProps } from '../types'
import { effectiveScope as resolveScope, type EntityScope } from './sheets'

export type { EntityScope } from './sheets'

interface EntityPanelProps extends SelectionProps {
  docs: LoadedDocument[]
  activeDocId: string | null
  /** Sheet shown in the viewer for the active document (null: whole document). */
  activeSection: DocumentSection | null
  scope: EntityScope
  onScope: (scope: EntityScope) => void
  proteinInfo: Record<string, ProteinInfo>
  onFocusMention: (m: Mention) => void
  organisms: Organism[]
  config: AppConfig | null
}

/** Right-hand panel: scope toggle (this sheet / this document / all documents), entity table and "Send to Flame". */
export default function EntityPanel({
  docs,
  activeDocId,
  activeSection,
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
  // With a single document "all" makes no difference; it is shown as "This document" (no Documents column).
  const effectiveScope = resolveScope(scope, docs.length, !!activeDoc, activeSection)
  const scopeDocId = effectiveScope === 'all' ? null : activeDocId
  const scopeSection = effectiveScope === 'sheet' ? activeSection : null
  const showScope = docs.length > 1 || !!activeSection
  const anyAnnotating = docs.some((d) => d.status === 'annotating' || (d.status === 'ready' && !d.pageTexts))

  return (
    <div className="entity-panel-inner">
      <div className="panel-head">
        <h2 className="panel-title">Entities</h2>
        {showScope && (
          <div className="segmented" role="radiogroup" aria-label="Show entities of">
            {activeSection && (
              <label className={effectiveScope === 'sheet' ? 'is-checked' : ''} title={`Only the sheet “${activeSection.name}”`}>
                <input type="radio" name="entity-scope" checked={effectiveScope === 'sheet'} onChange={() => onScope('sheet')} />
                This sheet
              </label>
            )}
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
            {docs.length > 1 && (
              <label className={effectiveScope === 'all' ? 'is-checked' : ''}>
                <input type="radio" name="entity-scope" checked={effectiveScope === 'all'} onChange={() => onScope('all')} />
                All documents
              </label>
            )}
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
          {effectiveScope !== 'all' && activeDoc && !activeDoc.annotation ? (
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
              scopeSection={scopeSection}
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
