// "Send to Flame" for the document (or sheet) shown in a tab: one list with the genes of this document only.
// Combining lists from several documents is a separate, global page (#/flame, CombineFlame.tsx).
import { useMemo, useState } from 'react'
import { ApiError, sendToFlame } from '../api'
import { organismName } from '../components/docState'
import { hrefOf } from '../components/route'
import { targetName } from '../sections'
import type { AppConfig, DocumentSection, FlameResponse, LoadedDocument, Organism, RefKey } from '../types'
import { parseRefKey } from '../types'
import { FLAME_MAX_IDS_PER_LIST, flameTargets } from './lists'
import { FLAME_LOGO, writeWaitingPage } from './shared'
import './flame.css'

interface QuickFlameProps {
  doc: LoadedDocument
  section: DocumentSection | null
  selected: ReadonlySet<RefKey>
  organisms: Organism[]
  config: AppConfig | null
}

/** Genes of a document (or sheet): all unambiguous gene candidates, and the selected gene candidates. */
export function genesOfTarget(doc: LoadedDocument, section: DocumentSection | null, selected: ReadonlySet<RefKey>) {
  const target = flameTargets([doc])
    .flatMap((d) => d.targets)
    .find((t) => (section ? t.section?.firstPage === section.firstPage : true))
  if (!target) return { all: [] as RefKey[], chosen: [] as RefKey[], taxid: undefined as number | undefined }
  const entities = doc.annotation?.entities ?? {}
  // A gene counts as recognised when some match names it unambiguously.
  const unambiguous = new Set<RefKey>()
  for (const refs of Object.values(entities)) if (refs.length === 1 && refs[0].type > 0) unambiguous.add(`${refs[0].type}:${refs[0].id}`)
  const all = target.geneKeys.filter((k) => unambiguous.has(k))
  const chosen = target.geneKeys.filter((k) => selected.has(k))
  return { all, chosen, taxid: target.taxid }
}

export default function QuickFlame({ doc, section, selected, organisms, config }: QuickFlameProps) {
  const { all, chosen, taxid } = useMemo(() => genesOfTarget(doc, section, selected), [doc, section, selected])
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<FlameResponse | null>(null)

  const genes = chosen.length > 0 ? chosen : all
  const name = targetName(doc.info, section)
  const organism = taxid !== undefined ? organisms.find((o) => o.taxid === taxid) : undefined
  const blocker =
    !doc.annotation
      ? 'Annotate the document first.'
      : genes.length === 0
        ? 'No genes or proteins were recognised here.'
        : taxid === undefined
          ? 'The organism of this document is unknown.'
          : organisms.length > 0 && !organism
            ? 'Genes of a custom taxonomy id cannot be sent to Flame.'
            : organism && !organism.inFlame
              ? `Flame 3.0 does not support ${organismName(organisms, taxid)}.`
              : genes.length > FLAME_MAX_IDS_PER_LIST
                ? `Flame accepts at most ${FLAME_MAX_IDS_PER_LIST.toLocaleString()} genes per list; select fewer.`
                : null

  async function send() {
    if (blocker || taxid === undefined) return
    const win = window.open('', '_blank') // synchronously, inside the click, so popup blockers allow it
    if (win) writeWaitingPage(win, 1)
    setSending(true)
    setError(null)
    setResult(null)
    try {
      const ids = [...new Set(genes.map((k) => parseRefKey(k).id))]
      const res = await sendToFlame({ organism: taxid, lists: [{ name, genes: ids }] })
      setResult(res)
      if (win && !win.closed) {
        win.opener = null
        win.location.href = res.url
      }
    } catch (e) {
      if (win && !win.closed) win.close()
      setError(e instanceof ApiError ? e.message : 'Sending to Flame failed. Please try again.')
    } finally {
      setSending(false)
    }
  }

  const what =
    chosen.length > 0
      ? `${chosen.length} selected ${chosen.length === 1 ? 'gene' : 'genes'}`
      : `all ${all.length} recognised ${all.length === 1 ? 'gene' : 'genes'}`

  return (
    <div className="qf" aria-label="Send this document's genes to Flame 3.0">
      <img src={FLAME_LOGO} alt="" width={21} height={32} />
      <div className="qf-text">
        <strong>Flame 3.0</strong>: send {genes.length > 0 ? what : 'the genes'} of <em>{name}</em> as one list for
        functional enrichment
        {taxid !== undefined && <> ({organismName(organisms, taxid)})</>}.{' '}
        <a href={hrefOf('flame')}>Combine lists from several documents…</a>
        {blocker && <div className="qf-note">{blocker}</div>}
        {error && (
          <div className="qf-note qf-error" role="alert">
            {error}
          </div>
        )}
        {result && (
          <div className="qf-note" role="status">
            Your Flame workspace is ready:{' '}
            <a href={result.url} target="_blank" rel="noopener noreferrer">
              open it
            </a>
            .
          </div>
        )}
      </div>
      <button type="button" className="qf-send" onClick={() => void send()} disabled={!!blocker || sending || !config}>
        {sending ? 'Sending…' : 'Send to Flame'}
      </button>
    </div>
  )
}
