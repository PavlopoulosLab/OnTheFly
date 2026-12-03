import { useCallback, useState } from 'react'
import QuickFlame from '../flame/QuickFlame'
import RunParameters from '../params/RunParameters'
import { OcrScopeNote } from './OcrNotice'
import { docsInScope, runReport, scopeItem, type ParamItem } from '../params/runParams'
import EntityTable from '../tables/EntityTable'
import { hrefOf } from './route'
import ScopeSwitch from './ScopeSwitch'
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
  const anyAnnotating = docs.some((d) => d.status === 'annotating' || (d.status === 'ready' && !d.pageTexts))
  const [tableParams, setTableParams] = useState<ParamItem[]>([])
  const onViewParams = useCallback((items: ParamItem[]) => setTableParams(items), [])
  const scopeDocs = docsInScope(effectiveScope, docs, activeDoc)

  return (
    <div className="entity-panel-inner">
      <div className="panel-head">
        <h2 className="panel-title">Entities</h2>
        <ScopeSwitch
          name="entity-scope"
          label="Show entities of"
          effectiveScope={effectiveScope}
          onScope={onScope}
          activeSection={activeSection}
          hasActiveDoc={!!activeDoc}
          docCount={docs.length}
        />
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
          <OcrScopeNote docs={scopeDocs} />
          {scopeDocs.length > 0 && (
            <RunParameters
              view="Entities"
              report={runReport(scopeDocs, scopeSection, organisms, config, [
                scopeItem(effectiveScope, activeDoc, scopeSection, docs.length),
                ...tableParams,
              ])}
            />
          )}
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
              onViewParams={onViewParams}
            />
          )}
          {effectiveScope !== 'all' && activeDoc?.annotation ? (
            <QuickFlame doc={activeDoc} section={scopeSection} selected={selected} organisms={organisms} config={config} />
          ) : (
            <p className="qf-hint">
              To send the genes of several documents or sheets to Flame 3.0, use{' '}
              <a href={hrefOf('flame')}>Gene Lists for Flame</a>.
            </p>
          )}
        </>
      )}
    </div>
  )
}
