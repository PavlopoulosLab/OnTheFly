// Shared behaviour of pop-up dialogs: the first field (or a given element) gets the focus, Tab and Shift+Tab stay
// inside the dialog, Escape closes only the dialog on top (dialogs can open over each other, e.g. the organism
// question over the literature view), and the focus returns to where it was when the dialog closes.
import { useEffect, type RefObject } from 'react'

const stack: object[] = []

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

export function useModal(box: RefObject<HTMLElement>, onClose: () => void, initialFocus?: string) {
  useEffect(() => {
    const id = {}
    stack.push(id)
    const previous = document.activeElement as HTMLElement | null
    const first = (initialFocus && box.current?.querySelector<HTMLElement>(initialFocus)) || box.current?.querySelector<HTMLElement>(FOCUSABLE)
    first?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (stack[stack.length - 1] !== id) return // another dialog is on top
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose()
        return
      }
      if (e.key !== 'Tab' || !box.current) return
      const items = Array.from(box.current.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.offsetParent !== null || el === document.activeElement)
      if (items.length === 0) return
      const head = items[0]
      const tail = items[items.length - 1]
      if (e.shiftKey && (document.activeElement === head || !box.current.contains(document.activeElement))) {
        e.preventDefault()
        tail.focus()
      } else if (!e.shiftKey && (document.activeElement === tail || !box.current.contains(document.activeElement))) {
        e.preventDefault()
        head.focus()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      const i = stack.indexOf(id)
      if (i >= 0) stack.splice(i, 1)
      if (previous && document.contains(previous)) previous.focus()
    }
    // onClose is expected to be stable (useCallback); the dialog is set up once per opening.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
}

/** Drag events inside a portal still reach React parents (e.g. a drop zone): keep them in the dialog. */
export const stopDrag = {
  onDragOver: (e: { stopPropagation: () => void }) => e.stopPropagation(),
  onDrop: (e: { stopPropagation: () => void }) => e.stopPropagation(),
  onDragLeave: (e: { stopPropagation: () => void }) => e.stopPropagation(),
}
