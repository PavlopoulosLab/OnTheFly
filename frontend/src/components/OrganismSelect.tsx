import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import type { Organism } from '../types'
import { filterOrganisms, organismLabel } from './docState'

interface OrganismSelectProps {
  organisms: Organism[]
  value: number
  onChange: (taxid: number) => void
  disabled?: boolean
  /** Visible label (default: "Organism (for genes/proteins)"). */
  label?: React.ReactNode
}

type Option = { kind: 'organism'; organism: Organism } | { kind: 'taxid'; taxid: number }

/**
 * Searchable organism picker (ARIA combobox with a list box). Typing filters by species, common name or
 * taxonomy id; a number that is not in the list can be used as a custom taxonomy id.
 */
export default function OrganismSelect({ organisms, value, onChange, disabled, label }: OrganismSelectProps) {
  const id = useId()
  const listId = `${id}-list`
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const listRef = useRef<HTMLUListElement>(null)

  const current = organisms.find((o) => o.taxid === value)

  const options = useMemo<Option[]>(() => {
    const list: Option[] = filterOrganisms(organisms, query).map((organism) => ({ kind: 'organism', organism }))
    const q = query.trim()
    if (/^\d+$/.test(q) && Number(q) > 0 && !organisms.some((o) => o.taxid === Number(q))) {
      list.push({ kind: 'taxid', taxid: Number(q) })
    }
    return list
  }, [organisms, query])

  useEffect(() => setActive(0), [query])

  // Keep the highlighted option visible while moving with the arrow keys.
  useEffect(() => {
    if (!open) return
    listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [active, open])

  const choose = (opt: Option | undefined) => {
    if (!opt) return
    onChange(opt.kind === 'organism' ? opt.organism.taxid : opt.taxid)
    setOpen(false)
    setQuery('')
  }

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault()
        if (!open) setOpen(true)
        else setActive((a) => Math.min(a + 1, options.length - 1))
        break
      case 'ArrowUp':
        e.preventDefault()
        setActive((a) => Math.max(a - 1, 0))
        break
      case 'Home':
        if (open) {
          e.preventDefault()
          setActive(0)
        }
        break
      case 'End':
        if (open) {
          e.preventDefault()
          setActive(options.length - 1)
        }
        break
      case 'Enter':
        if (open) {
          e.preventDefault()
          choose(options[active])
        }
        break
      case 'Escape':
        if (open) {
          e.preventDefault()
          setOpen(false)
          setQuery('')
        }
        break
    }
  }

  const display = current ? organismLabel(current) : `Taxonomy id ${value}`

  return (
    <div className="combobox">
      <label htmlFor={id} className="field-label">
        {label ?? (
          <>
            Organism <span className="field-hint">(for genes/proteins)</span>
          </>
        )}
      </label>
      <div className="combobox-control">
        <input
          id={id}
          className="input"
          type="text"
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={open && options[active] ? `${id}-opt-${active}` : undefined}
          autoComplete="off"
          spellCheck={false}
          disabled={disabled}
          value={open ? query : display}
          placeholder={open ? 'Search species, common name or taxid' : undefined}
          onFocus={(e) => {
            setOpen(true)
            setQuery('')
            e.target.select()
          }}
          onBlur={() => {
            setOpen(false)
            setQuery('')
          }}
          onChange={(e) => {
            setQuery(e.target.value)
            setOpen(true)
          }}
          onKeyDown={onKeyDown}
        />
        <span className="combobox-caret" aria-hidden="true">
          ▾
        </span>
      </div>
      {open && (
        <ul id={listId} ref={listRef} className="listbox" role="listbox" aria-label="Organisms">
          {options.length === 0 && (
            <li className="listbox-empty" role="presentation">
              No organism matches “{query}”. Type a numeric NCBI taxonomy id to use another organism.
            </li>
          )}
          {options.map((opt, i) => {
            const selected = opt.kind === 'organism' ? opt.organism.taxid === value : opt.taxid === value
            return (
              <li
                key={opt.kind === 'organism' ? opt.organism.taxid : `custom-${opt.taxid}`}
                id={`${id}-opt-${i}`}
                data-index={i}
                role="option"
                aria-selected={selected}
                className={`listbox-option${i === active ? ' is-active' : ''}`}
                // mousedown instead of click: fires before the input's blur closes the list
                onMouseDown={(e) => {
                  e.preventDefault()
                  choose(opt)
                }}
                onMouseMove={() => setActive(i)}
              >
                {opt.kind === 'organism' ? (
                  <>
                    <span>{organismLabel(opt.organism)}</span>
                    {!opt.organism.inFlame && <span className="tag tag-warn">not in Flame</span>}
                  </>
                ) : (
                  <span>Use taxonomy id {opt.taxid}</span>
                )}
              </li>
            )
          })}
        </ul>
      )}
      {current && !current.inFlame && (
        <p className="notice notice-warn">
          Flame 3.0 does not support this organism: its genes can be annotated but not sent to Flame.
        </p>
      )}
      {!current && organisms.length > 0 && (
        <p className="notice notice-warn">
          Custom taxonomy id. Genes are only found if the JensenLab tagger knows this organism, and Flame may not support it.
        </p>
      )}
    </div>
  )
}
