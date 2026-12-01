// Global page: combine the genes of several documents and sheets into Flame lists and send them in one go.
// (Each document's Entities tab has its own one-click "Send to Flame" for just that document.)
import { hrefOf } from '../components/route'
import SendToFlame from '../flame/SendToFlame'
import type { AppConfig, LoadedDocument, Organism, ProteinInfo, RefKey } from '../types'

interface FlameListsProps {
  docs: LoadedDocument[]
  selected: ReadonlySet<RefKey>
  proteinInfo: Record<string, ProteinInfo>
  organisms: Organism[]
  config: AppConfig | null
}

export default function FlameLists({ docs, selected, proteinInfo, organisms, config }: FlameListsProps) {
  const annotated = docs.filter((d) => d.annotation)
  return (
    <article className="doc-page flame-lists-page">
      <header className="doc-hero">
        <h1>Combine gene lists for Flame 3.0</h1>
        <p className="lead">
          Collect the genes of several documents and sheets and send them to Flame 3.0 together: as one list per
          document/sheet, compared side by side in one Flame workspace, or as one merged list. To send the genes of a
          single document, use the <em>Send to Flame</em> button in its <em>Entities</em> tab.
        </p>
      </header>
      {annotated.length === 0 ? (
        <section className="doc-section">
          <p>
            No annotated documents yet. <a href={hrefOf('annotate')}>Add documents</a> first; their genes then appear here.
          </p>
        </section>
      ) : (
        <section className="doc-section">
          <SendToFlame docs={docs} selected={selected} proteinInfo={proteinInfo} organisms={organisms} config={config} />
          <p className="muted">
            Lists hold either the genes you selected (in the tables, hover cards or charts) or all genes recognised
            in each ticked document/sheet, as chosen under <em>Genes to send</em>.{' '}
            <a href={hrefOf('annotate')}>Back to the documents</a>.
          </p>
        </section>
      )}
    </article>
  )
}
