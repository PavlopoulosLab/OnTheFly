// "Full screen" for the main area (document, entity tables, statistics): the browser's full-screen mode on that
// element only, so the document or table gets the whole screen. Esc (or the button) leaves it.
import { useEffect, useState, type RefObject } from 'react'

type FsElement = HTMLElement & { webkitRequestFullscreen?: () => Promise<void> | void }
type FsDocument = Document & { webkitFullscreenElement?: Element | null; webkitExitFullscreen?: () => Promise<void> | void }

export function fullscreenElement(): Element | null {
  const d = document as FsDocument
  return d.fullscreenElement ?? d.webkitFullscreenElement ?? null
}

function supported(): boolean {
  const el = document.documentElement as FsElement
  return typeof el.requestFullscreen === 'function' || typeof el.webkitRequestFullscreen === 'function'
}

interface FullscreenButtonProps {
  /** The element to show on the whole screen (a ref, or a function that finds it). */
  target: RefObject<HTMLElement> | (() => HTMLElement | null)
  /** Extra class, e.g. for the smaller copy in the viewer toolbar. */
  className?: string
}

const resolve = (target: FullscreenButtonProps['target']) => (typeof target === 'function' ? target() : target.current)

/** Four corner arrows (expand) or inward arrows (collapse); drawn with currentColor. */
function Icon({ active }: { active: boolean }) {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      {active ? (
        <path d="M9 3v6H3M15 3v6h6M9 21v-6H3M15 21v-6h6" />
      ) : (
        <path d="M3 9V3h6M21 9V3h-6M3 15v6h6M21 15v6h-6" />
      )}
    </svg>
  )
}

export default function FullscreenButton({ target, className }: FullscreenButtonProps) {
  const [active, setActive] = useState(false)
  useEffect(() => {
    const update = () => {
      const el = resolve(target)
      setActive(!!el && fullscreenElement() === el)
    }
    document.addEventListener('fullscreenchange', update)
    document.addEventListener('webkitfullscreenchange', update)
    return () => {
      document.removeEventListener('fullscreenchange', update)
      document.removeEventListener('webkitfullscreenchange', update)
    }
  }, [target])

  if (!supported()) return null

  const toggle = async () => {
    const d = document as FsDocument
    const el = resolve(target) as FsElement | null
    try {
      if (fullscreenElement()) await (d.exitFullscreen ? d.exitFullscreen() : d.webkitExitFullscreen?.())
      else if (el) await (el.requestFullscreen ? el.requestFullscreen() : el.webkitRequestFullscreen?.())
    } catch {
      /* refused by the browser (e.g. not allowed in a frame): nothing to do */
    }
  }

  return (
    <button
      type="button"
      className={`fullscreen-btn${active ? ' is-active' : ''}${className ? ` ${className}` : ''}`}
      onClick={() => void toggle()}
      aria-pressed={active}
      title={active ? 'Leave full screen (Esc)' : 'Show the document, tables or charts on the whole screen'}
    >
      <Icon active={active} />
      <span>{active ? 'Exit full screen' : 'Full screen'}</span>
    </button>
  )
}
