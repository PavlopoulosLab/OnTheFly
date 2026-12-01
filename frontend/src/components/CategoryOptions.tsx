import { useEffect, useRef } from 'react'
import { DEFAULT_CATEGORIES } from '../categories'
import type { CategoryKey } from '../types'
import { groupCategories } from './docState'

interface CategoryOptionsProps {
  value: CategoryKey[]
  onChange: (categories: CategoryKey[]) => void
  disabled?: boolean
}

const GROUPS = groupCategories()

/** Checkbox that can show the "some selected" state. */
function GroupCheckbox(props: { checked: boolean; indeterminate: boolean; onChange: (on: boolean) => void; label: string; disabled?: boolean }) {
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = props.indeterminate
  }, [props.indeterminate])
  return (
    <input
      ref={ref}
      type="checkbox"
      checked={props.checked}
      onChange={(e) => props.onChange(e.target.checked)}
      aria-label={props.label}
      disabled={props.disabled}
    />
  )
}

/** Entity categories to annotate, grouped as in the legend, with their highlight colours. */
export default function CategoryOptions({ value, onChange, disabled }: CategoryOptionsProps) {
  const selected = new Set(value)
  // Keep the canonical order of CATEGORIES so that settings compare equal regardless of click order.
  const set = (keys: CategoryKey[], on: boolean) => {
    const next = new Set(selected)
    keys.forEach((k) => (on ? next.add(k) : next.delete(k)))
    onChange(DEFAULT_CATEGORIES.filter((k) => next.has(k)))
  }

  return (
    <fieldset className="categories" disabled={disabled}>
      <legend className="field-label">Entity types</legend>
      <div className="row gap-sm categories-bulk">
        <button type="button" className="btn btn-link" onClick={() => onChange([...DEFAULT_CATEGORIES])}>
          All
        </button>
        <button type="button" className="btn btn-link" onClick={() => onChange([])}>
          None
        </button>
      </div>
      {GROUPS.map(({ group, items }) => {
        const keys = items.map((c) => c.key)
        const on = keys.filter((k) => selected.has(k)).length
        return (
          <div key={group} className="category-group" role="group" aria-label={group}>
            {items.length > 1 ? (
              <label className="category-group-head">
                <GroupCheckbox
                  checked={on === keys.length}
                  indeterminate={on > 0 && on < keys.length}
                  onChange={(checked) => set(keys, checked)}
                  label={`All ${group}`}
                  disabled={disabled}
                />
                <span className="swatch" style={{ background: items[0].color }} aria-hidden="true" />
                <span>{group}</span>
              </label>
            ) : null}
            <ul className={items.length > 1 ? 'category-items nested' : 'category-items'}>
              {items.map((c) => (
                <li key={c.key}>
                  <label>
                    <input type="checkbox" checked={selected.has(c.key)} onChange={(e) => set([c.key], e.target.checked)} />
                    {items.length === 1 && <span className="swatch" style={{ background: c.color }} aria-hidden="true" />}
                    <span>{c.label}</span>
                  </label>
                </li>
              ))}
            </ul>
          </div>
        )
      })}
      {value.length === 0 && <p className="notice notice-warn">Select at least one entity type to annotate.</p>}
    </fieldset>
  )
}
