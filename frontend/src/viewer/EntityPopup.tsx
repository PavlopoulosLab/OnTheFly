import { forwardRef, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { fullscreenElement } from '../components/FullscreenButton'
import { categoryOf } from '../categories'
import { displayId, linksFor, sourceLink } from '../links'
import type { EntityRef, ProteinInfo, SelectionProps } from '../types'
import { refKey } from '../types'

export interface EntityPopupProps extends SelectionProps {
  /** Element the popup points at (the hovered/focused mark). */
  anchor: HTMLElement
  /** Matched text in the document. */
  text: string
  candidates: EntityRef[]
  proteinInfo: Record<string, ProteinInfo>
  /** Number of mentions of this match key in the document. */
  mentionCount: number
  /** Shown when the document's text comes from OCR (image recognition). */
  ocrNote?: string | null
  pinned: boolean
  onPointerEnter: () => void
  onPointerLeave: () => void
  onClose: () => void
}

export interface EntityPopupHandle {
  /** Recompute the position (e.g. after the document scrolled). */
  reposition: () => void
  /** Move keyboard focus into the popup. */
  focus: () => void
  element: HTMLElement | null
}

const GAP = 6
const MARGIN = 8

/** Accessible name of a candidate's checkbox, e.g. "Select TP53 (ENSP00000269305)"; ambiguous matches have several. */
export function selectLabel(name: string, ref: EntityRef): string {
  return `Select ${name} (${displayId(ref)})`
}

/**
 * Hover card for one highlighted match: candidates with category, name, description, identifier,
 * database links and a selection checkbox each. Rendered in a portal with position: fixed and kept on
 * screen (below the mark, flipped above when there is no room).
 */
const EntityPopup = forwardRef<EntityPopupHandle, EntityPopupProps>(function EntityPopup(props, ref) {
  const { anchor, text, candidates, proteinInfo, mentionCount, pinned, selected, onSelect } = props
  const boxRef = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)

  const reposition = () => {
    const box = boxRef.current
    if (!box) return
    const a = anchor.getBoundingClientRect()
    const vw = document.documentElement.clientWidth || window.innerWidth
    const vh = document.documentElement.clientHeight || window.innerHeight
    const w = box.offsetWidth
    const h = box.offsetHeight
    const left = Math.min(Math.max(MARGIN, a.left), Math.max(MARGIN, vw - w - MARGIN))
    let top = a.bottom + GAP
    if (top + h > vh - MARGIN) {
      const above = a.top - GAP - h
      top = above >= MARGIN ? above : Math.max(MARGIN, vh - h - MARGIN)
    }
    setPos((p) => (p && p.left === left && p.top === top ? p : { left, top }))
  }

  useImperativeHandle(ref, () => ({
    reposition,
    focus: () => boxRef.current?.querySelector<HTMLElement>('input, a, button')?.focus(),
    get element() {
      return boxRef.current
    },
  }))

  // Position before paint; again whenever the anchor or the content changes size.
  useLayoutEffect(reposition, [anchor, candidates, proteinInfo, pinned])

  const ambiguous = candidates.length > 1
  return createPortal(
    <div
      ref={boxRef}
      className={`otf-popup${pinned ? ' otf-popup-pinned' : ''}`}
      role="dialog"
      aria-label={`Annotation of “${text}”`}
      style={{ left: pos?.left ?? 0, top: pos?.top ?? 0, visibility: pos ? 'visible' : 'hidden' }}
      onMouseEnter={props.onPointerEnter}
      onMouseLeave={props.onPointerLeave}
    >
      <div className="otf-popup-head">
        <span className="otf-popup-text">{text}</span>
        <button type="button" className="otf-popup-close" aria-label="Close" onClick={props.onClose}>
          ×
        </button>
      </div>
      {ambiguous && (
        <div className="otf-popup-ambiguous" role="note">
          Ambiguous: {candidates.length} candidates
        </div>
      )}
      {candidates.length === 0 && <div className="otf-popup-empty">No identifier was returned for this match.</div>}
      <ul className="otf-popup-list">
        {candidates.map((c) => {
          const key = refKey(c)
          const def = categoryOf(c)
          const info = c.type > 0 ? proteinInfo[c.id] : undefined
          const name = info?.name || text
          const source = sourceLink(c, info)
          const links = linksFor(c, info).filter((l) => l.url !== source?.url)
          return (
            <li key={key} className="otf-popup-item">
              <div className="otf-popup-cat">
                <span className="otf-dot" style={{ background: def?.color ?? '#bbb' }} aria-hidden="true" />
                {def?.label ?? `Entity type ${c.type}`}
              </div>
              <div className="otf-popup-name">{name}</div>
              {info?.annotation && <div className="otf-popup-desc">{info.annotation}</div>}
              <div className="otf-popup-id">
                {source ? (
                  <a href={source.url} target="_blank" rel="noopener noreferrer" title={`Open ${displayId(c)} in ${source.label}`}>
                    <code>{displayId(c)}</code> <span className="otf-popup-source">{source.label} ↗</span>
                  </a>
                ) : (
                  <code>{displayId(c)}</code>
                )}
              </div>
              {links.length > 0 && (
                <div className="otf-popup-links">
                  {links.map((l) => (
                    <a key={l.label + l.url} href={l.url} target="_blank" rel="noopener noreferrer">
                      {l.label}
                    </a>
                  ))}
                </div>
              )}
              <label className="otf-popup-select">
                <input
                  type="checkbox"
                  checked={selected.has(key)}
                  onChange={(e) => onSelect([key], e.target.checked)}
                  aria-label={selectLabel(name, c)}
                />
                Select
              </label>
            </li>
          )
        })}
      </ul>
      {props.ocrNote && (
        <div className="otf-popup-ocr" role="note">
          <span aria-hidden="true">⚠</span> {props.ocrNote}
        </div>
      )}
      <div className="otf-popup-foot">
        {mentionCount} {mentionCount === 1 ? 'mention' : 'mentions'} in this document
      </div>
    </div>,
    // In full-screen mode only the full-screen element is shown: put the card inside it.
    (fullscreenElement() as HTMLElement | null) ?? document.body,
  )
})

export default EntityPopup
