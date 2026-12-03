// "Open in NORMA" / "Open in Arena3Dweb": sends the network on screen (entity types as NORMA groups and
// Arena3Dweb layers) through the OnTheFly server and opens the viewer's link in a new tab.
import { useState } from 'react'
import { ApiError, sendNetwork } from '../api'
import { asset } from '../components/Header'
import type { ExportNetwork } from './networkExport'

type Tool = 'norma' | 'arena3d'

const TOOLS: { tool: Tool; label: string; logo: string; what: string; keep: string }[] = [
  {
    tool: 'norma',
    label: 'NORMA',
    logo: 'norma-logo.svg',
    what: 'entity types as annotation groups (hulls)',
    keep: 'the link works for 24 hours',
  },
  {
    tool: 'arena3d',
    label: 'Arena3Dweb',
    logo: 'arena3d-logo.png',
    what: 'entity types as layers of a 3D multilayer network',
    keep: 'the link works for 1 hour',
  },
]

function waitingPage(win: Window, label: string) {
  try {
    win.document.title = `Opening ${label}…`
    win.document.body.style.font = '16px system-ui, sans-serif'
    win.document.body.style.padding = '2rem'
    win.document.body.textContent = `Sending the co-occurrence network to ${label}…`
  } catch {
    /* not scriptable; it is redirected anyway */
  }
}

export default function ViewerLinks({ network, name, weightLabel }: { network: ExportNetwork; name: string; weightLabel: string }) {
  const [busy, setBusy] = useState<Tool | null>(null)
  const [result, setResult] = useState<{ tool: Tool; url: string } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const empty = network.edges.length === 0

  const open = async (tool: Tool, label: string) => {
    const win = window.open('', '_blank') // inside the click, so popup blockers allow it
    if (win) waitingPage(win, label)
    setBusy(tool)
    setError(null)
    setResult(null)
    try {
      const res = await sendNetwork({
        tool,
        name,
        nodes: network.nodes.map(({ name: n, group, color, mentions }) => ({ name: n, group, color, mentions })),
        edges: network.edges.map(({ source, target, weight, relation }) => ({ source, target, weight, relation })),
      })
      setResult({ tool, url: res.url })
      if (win && !win.closed) {
        win.opener = null
        win.location.href = res.url
      }
    } catch (e) {
      if (win && !win.closed) win.close()
      setError(e instanceof ApiError ? e.message : `Sending to ${label} failed. Please try again.`)
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="nw-viewers" aria-label="Open the network in another viewer">
      <span className="nw-label">Open in</span>
      {TOOLS.map((t) => (
        <button
          key={t.tool}
          type="button"
          className="nw-viewer"
          disabled={empty || busy !== null}
          onClick={() => void open(t.tool, t.label)}
          title={`Send this network (${network.nodes.length} terms, ${network.edges.length} links; ${weightLabel} as weights) to ${t.label}: ${t.what}; ${t.keep}`}
        >
          <img src={asset(t.logo)} alt="" height={30} />
          <span className="nw-viewer-name">{t.label}</span>
          {busy === t.tool && <span className="spinner" aria-hidden="true" />}
        </button>
      ))}
      <span className="st-sub">entity types become NORMA groups and Arena3Dweb layers</span>
      {error && (
        <p className="notice notice-error" role="alert">
          {error}
        </p>
      )}
      {result && (
        <p className="st-sub" role="status">
          Opened in {TOOLS.find((t) => t.tool === result.tool)!.label}:{' '}
          <a href={result.url} target="_blank" rel="noopener noreferrer">
            {result.url}
          </a>
        </p>
      )}
    </div>
  )
}
