// Divider between the left panel (documents and annotation options) and the main area: drag it to change the
// panel's width, double-click to reset, arrow keys to move it; its button collapses the panel and brings it back.
// Width and collapsed state are remembered in the browser.
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'

export const SIDEBAR_MIN = 220
export const SIDEBAR_MAX = 640
const KEY_STEP = 24
const WIDTH_KEY = 'otf.sidebar.width'
const HIDDEN_KEY = 'otf.sidebar.hidden'

function read(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function write(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key)
    else localStorage.setItem(key, value)
  } catch {
    /* storage unavailable: the layout is simply not remembered */
  }
}

/** Width within the limits, and never more than half of the workspace. */
export function clampWidth(width: number, workspaceWidth: number): number {
  const max = Math.max(SIDEBAR_MIN, Math.min(SIDEBAR_MAX, Math.floor(workspaceWidth / 2)))
  return Math.round(Math.min(max, Math.max(SIDEBAR_MIN, width)))
}

/** Sidebar width (null: the stylesheet's default) and collapsed state, remembered per browser. */
export function useSidebarLayout() {
  const [width, setWidthState] = useState<number | null>(() => {
    const v = Number(read(WIDTH_KEY))
    return Number.isFinite(v) && v >= SIDEBAR_MIN && v <= SIDEBAR_MAX ? v : null
  })
  const [hidden, setHiddenState] = useState(() => read(HIDDEN_KEY) === '1')
  const setWidth = useCallback((w: number | null) => {
    setWidthState(w)
    write(WIDTH_KEY, w === null ? null : String(w))
  }, [])
  const setHidden = useCallback((h: boolean) => {
    setHiddenState(h)
    write(HIDDEN_KEY, h ? '1' : null)
  }, [])
  return { width, setWidth, hidden, setHidden }
}

interface SidebarResizerProps {
  /** The workspace element (its left edge and width bound the drag). */
  workspace: React.RefObject<HTMLElement>
  /** The sidebar element (its current width when the drag starts). */
  sidebar: React.RefObject<HTMLElement>
  width: number | null
  onWidth: (width: number | null) => void
  hidden: boolean
  onHidden: (hidden: boolean) => void
  /** id of the sidebar, for aria-controls. */
  sidebarId: string
}

export default function SidebarResizer({ workspace, sidebar, width, onWidth, hidden, onHidden, sidebarId }: SidebarResizerProps) {
  const [dragging, setDragging] = useState(false)
  const drag = useRef<{ startX: number; startWidth: number; left: number; total: number } | null>(null)

  useEffect(() => {
    document.body.classList.toggle('is-resizing-sidebar', dragging)
    return () => document.body.classList.remove('is-resizing-sidebar')
  }, [dragging])

  const current = () => width ?? sidebar.current?.getBoundingClientRect().width ?? 300

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (hidden || e.button !== 0 || (e.target as HTMLElement).closest('button')) return
    const box = workspace.current?.getBoundingClientRect()
    if (!box) return
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { startX: e.clientX, startWidth: current(), left: box.left, total: box.width }
    setDragging(true)
  }

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current
    if (!d) return
    onWidth(clampWidth(d.startWidth + e.clientX - d.startX, d.total))
  }

  const endDrag = (e: PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return
    drag.current = null
    setDragging(false)
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
  }

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return
    const total = workspace.current?.getBoundingClientRect().width ?? 1200
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      if (hidden) return
      e.preventDefault()
      onWidth(clampWidth(current() + (e.key === 'ArrowLeft' ? -KEY_STEP : KEY_STEP), total))
    } else if (e.key === 'Home') {
      e.preventDefault()
      onWidth(null)
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      onHidden(!hidden)
    }
  }

  const shown = Math.round(current())
  return (
    <div
      className={`sidebar-resizer${dragging ? ' is-dragging' : ''}${hidden ? ' is-collapsed' : ''}`}
      role="separator"
      aria-orientation="vertical"
      aria-controls={sidebarId}
      aria-label={hidden ? 'Left panel hidden: press Enter to show it' : 'Resize the left panel (arrow keys; Home resets; Enter hides it)'}
      aria-valuemin={SIDEBAR_MIN}
      aria-valuemax={SIDEBAR_MAX}
      aria-valuenow={hidden ? 0 : shown}
      tabIndex={0}
      title={hidden ? undefined : 'Drag to resize · double-click to reset'}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onDoubleClick={(e) => {
        if (!hidden && !(e.target as HTMLElement).closest('button')) onWidth(null)
      }}
      onKeyDown={onKeyDown}
    >
      <button
        type="button"
        className="sidebar-toggle"
        tabIndex={-1}
        aria-label={hidden ? 'Show the left panel' : 'Hide the left panel'}
        title={hidden ? 'Show the left panel (documents and annotation options)' : 'Hide the left panel'}
        onClick={() => onHidden(!hidden)}
      >
        <span aria-hidden="true">{hidden ? '»' : '«'}</span>
      </button>
    </div>
  )
}
