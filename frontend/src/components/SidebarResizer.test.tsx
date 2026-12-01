import { act, useRef } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import SidebarResizer, { clampWidth, SIDEBAR_MAX, SIDEBAR_MIN, useSidebarLayout } from './SidebarResizer'

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  try {
    localStorage.clear()
  } catch {
    /* no storage in this environment */
  }
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

function Harness() {
  const workspace = useRef<HTMLDivElement>(null)
  const sidebar = useRef<HTMLElement>(null)
  const layout = useSidebarLayout()
  return (
    <div ref={workspace} data-width={layout.width ?? 'default'} data-hidden={String(layout.hidden)}>
      <aside id="sb" ref={sidebar} />
      <SidebarResizer
        workspace={workspace}
        sidebar={sidebar}
        width={layout.width}
        onWidth={layout.setWidth}
        hidden={layout.hidden}
        onHidden={layout.setHidden}
        sidebarId="sb"
      />
    </div>
  )
}

const state = () => container.firstElementChild as HTMLElement
const separator = () => container.querySelector('[role="separator"]') as HTMLElement
const key = (k: string) => act(() => separator().dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true })))

describe('SidebarResizer', () => {
  it('keeps the width within limits and at most half of the workspace', () => {
    expect(clampWidth(100, 2000)).toBe(SIDEBAR_MIN)
    expect(clampWidth(5000, 2000)).toBe(SIDEBAR_MAX)
    expect(clampWidth(500, 800)).toBe(400)
    expect(clampWidth(333.4, 2000)).toBe(333)
  })

  it('resizes with the arrow keys, resets with Home and hides/shows with the button or Enter', () => {
    act(() => root.render(<Harness />))
    expect(separator().getAttribute('aria-orientation')).toBe('vertical')
    // jsdom has no layout: the sidebar measures 0, the workspace 0 wide (half of it is below the minimum).
    key('ArrowRight')
    expect(state().dataset.width).toBe(String(SIDEBAR_MIN))
    key('Home')
    expect(state().dataset.width).toBe('default')

    const toggle = container.querySelector('.sidebar-toggle') as HTMLButtonElement
    expect(toggle.getAttribute('aria-label')).toBe('Hide the left panel')
    act(() => toggle.click())
    expect(state().dataset.hidden).toBe('true')
    expect(toggle.getAttribute('aria-label')).toBe('Show the left panel')
    key('Enter')
    expect(state().dataset.hidden).toBe('false')
  })
})
