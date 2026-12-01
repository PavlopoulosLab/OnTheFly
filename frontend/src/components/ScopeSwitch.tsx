import type { DocumentSection } from '../types'
import type { EntityScope } from './sheets'

/** "This sheet / This document / All documents", shared by the Entities and Statistics tabs. */
export default function ScopeSwitch({
  name,
  label,
  effectiveScope,
  onScope,
  activeSection,
  hasActiveDoc,
  docCount,
}: {
  /** Radio group name (unique per tab). */
  name: string
  label: string
  effectiveScope: EntityScope
  onScope: (scope: EntityScope) => void
  activeSection: DocumentSection | null
  hasActiveDoc: boolean
  docCount: number
}) {
  if (docCount <= 1 && !activeSection) return null
  return (
    <div className="segmented" role="radiogroup" aria-label={label}>
      {activeSection && (
        <label className={effectiveScope === 'sheet' ? 'is-checked' : ''} title={`Only the sheet “${activeSection.name}”`}>
          <input type="radio" name={name} checked={effectiveScope === 'sheet'} onChange={() => onScope('sheet')} />
          This sheet
        </label>
      )}
      <label className={effectiveScope === 'document' ? 'is-checked' : ''}>
        <input
          type="radio"
          name={name}
          checked={effectiveScope === 'document'}
          onChange={() => onScope('document')}
          disabled={!hasActiveDoc}
        />
        This document
      </label>
      {docCount > 1 && (
        <label className={effectiveScope === 'all' ? 'is-checked' : ''}>
          <input type="radio" name={name} checked={effectiveScope === 'all'} onChange={() => onScope('all')} />
          All documents
        </label>
      )}
    </div>
  )
}
