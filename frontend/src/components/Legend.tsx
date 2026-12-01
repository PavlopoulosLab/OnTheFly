import { CATEGORIES } from '../categories'
import type { CategoryKey } from '../types'
import { groupCategories } from './docState'

interface LegendProps {
  /** Categories that can appear (annotated or requested). */
  categories: ReadonlySet<CategoryKey>
  visible: ReadonlySet<CategoryKey>
  onToggle: (keys: CategoryKey[], visible: boolean) => void
  /** Highlights per category in the current document. */
  counts: Map<CategoryKey, number>
}

/**
 * Colour legend of the highlights. Categories that share a colour (e.g. the three GO aspects) form one item;
 * each item toggles the highlights of its categories.
 */
export default function Legend({ categories, visible, onToggle, counts }: LegendProps) {
  // Once the document is annotated, list only the types it contains (plus hidden ones, so they can be shown again).
  const annotated = counts.size > 0
  const groups = groupCategories(
    CATEGORIES.filter((c) => categories.has(c.key) && (!annotated || (counts.get(c.key) ?? 0) > 0 || !visible.has(c.key))),
  )
  if (groups.length === 0) return null
  const hidden = [...categories].filter((k) => !visible.has(k))

  return (
    <div className="legend" role="group" aria-label="Highlight colours (click to show or hide)">
      {groups.map(({ group, items }) => {
        const keys = items.map((c) => c.key)
        const shown = keys.some((k) => visible.has(k))
        const count = keys.reduce((n, k) => n + (counts.get(k) ?? 0), 0)
        const title = items.length > 1 ? items.map((c) => c.label).join(', ') : items[0].label
        return (
          <button
            key={group}
            type="button"
            className={`legend-item${shown ? '' : ' is-off'}`}
            aria-pressed={shown}
            title={`${shown ? 'Hide' : 'Show'} ${title}`}
            onClick={() => onToggle(keys, !shown)}
          >
            <span className="swatch" style={{ background: items[0].color }} aria-hidden="true" />
            <span>{items.length > 1 ? group : items[0].label}</span>
            <span className="legend-count">{count}</span>
          </button>
        )
      })}
      {hidden.length > 0 && (
        <button type="button" className="btn btn-link" onClick={() => onToggle(hidden, true)}>
          Show all
        </button>
      )}
    </div>
  )
}
