import { useRef, type KeyboardEvent } from 'react'

export type MainView = 'document' | 'entities' | 'statistics' | 'network'

export const VIEW_TAB_ID = (view: MainView) => `view-tab-${view}`
export const VIEW_PANEL_ID = (view: MainView) => `view-panel-${view}`

const VIEWS: { view: MainView; label: string }[] = [
  { view: 'document', label: 'Document' },
  { view: 'entities', label: 'Entities' },
  { view: 'statistics', label: 'Statistics' },
  { view: 'network', label: 'Co-occurrence analysis' },
]

interface ViewTabsProps {
  view: MainView
  onChange: (view: MainView) => void
  /** Number of distinct entities in the current document or sheet; null while unknown (not annotated yet). */
  entityCount: number | null
  /** Show a spinner on the Entities tab while annotation is running. */
  annotating: boolean
}

/** "Document | Entities | Statistics" tabs: the entity table and the charts live in tabs parallel to the document viewer. */
export default function ViewTabs({ view, onChange, entityCount, annotating }: ViewTabsProps) {
  const refs = useRef<Record<MainView, HTMLButtonElement | null>>({ document: null, entities: null, statistics: null, network: null })

  // Arrow keys / Home / End move between the tabs (WAI-ARIA tabs pattern, automatic activation).
  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    const i = VIEWS.findIndex((v) => v.view === view)
    let next: number | null = null
    if (e.key === 'ArrowRight') next = (i + 1) % VIEWS.length
    else if (e.key === 'ArrowLeft') next = (i - 1 + VIEWS.length) % VIEWS.length
    else if (e.key === 'Home') next = 0
    else if (e.key === 'End') next = VIEWS.length - 1
    if (next === null) return
    e.preventDefault()
    const target = VIEWS[next].view
    onChange(target)
    refs.current[target]?.focus()
  }

  return (
    <div className="view-tabs" role="tablist" aria-label="Show the document, its entities or their statistics">
      {VIEWS.map(({ view: v, label }) => {
        const selected = v === view
        return (
          <button
            key={v}
            ref={(el) => {
              refs.current[v] = el
            }}
            type="button"
            role="tab"
            id={VIEW_TAB_ID(v)}
            aria-controls={VIEW_PANEL_ID(v)}
            aria-selected={selected}
            tabIndex={selected ? 0 : -1}
            className={`view-tab${selected ? ' is-active' : ''}`}
            onClick={() => onChange(v)}
            onKeyDown={onKeyDown}
          >
            {label}
            {v === 'entities' &&
              (annotating && entityCount === null ? (
                <span className="spinner spinner-sm" aria-label="annotating" />
              ) : entityCount !== null ? (
                <span className="view-tab-count">{entityCount}</span>
              ) : null)}
          </button>
        )
      })}
    </div>
  )
}
