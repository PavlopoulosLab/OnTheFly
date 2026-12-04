// Small building blocks shared by the Help and About pages.
import type { ReactNode } from 'react'
import type { CategoryDef } from '../categories'
import { linksFor, type DbLink } from '../links'
import type { CategoryKey, EntityRef } from '../types'

export function Section(props: { id: string; title: string; children: ReactNode; className?: string }) {
  const { id, title, children, className } = props
  return (
    <section id={id} className={`doc-section${className ? ` ${className}` : ''}`} aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>{title}</h2>
      {children}
    </section>
  )
}

export const ExtLink = ({ href, children }: { href: string; children: ReactNode }) => (
  <a href={href} target="_blank" rel="noopener noreferrer">
    {children}
  </a>
)

/** A representative identifier per category, used only to list which databases its entities link to. */
const SAMPLE_REFS: Record<CategoryKey, EntityRef> = {
  protein: { type: 9606, id: 'ENSP00000269305' },
  chemical: { type: -1, id: 'CIDs00002244' },
  organism: { type: -2, id: '9606' },
  go_bp: { type: -21, id: 'GO:0006915' },
  go_cc: { type: -22, id: 'GO:0005634' },
  go_mf: { type: -23, id: 'GO:0003700' },
  tissue: { type: -25, id: 'BTO:0000089' },
  disease: { type: -26, id: 'DOID:162' },
  environment: { type: -27, id: 'ENVO:00002001' },
  apo: { type: -28, id: 'APO:0000001' },
  fypo: { type: -29, id: 'FYPO:0000001' },
  mpheno: { type: -30, id: 'MP:0000001' },
  nbo: { type: -31, id: 'NBO:0000001' },
  mammalian_phenotype: { type: -36, id: 'MP:0000001' },
  custom: { type: -1000, id: 'my term' },
}

/** "OLS (DOID)" rather than a bare "OLS", so readers see which ontology is used. */
function linkName(link: DbLink): string {
  const ontology = /\/ontologies\/([^/]+)\//.exec(link.url)?.[1]
  return link.label === 'OLS' && ontology ? `OLS (${ontology.toUpperCase()})` : link.label
}

/** Databases the entities of a category link to, derived from links.ts so the help stays in step with the app. */
export function databasesOf(c: CategoryDef): string {
  const sample = SAMPLE_REFS[c.key]
  const protein = c.key === 'protein' ? { id: sample.id, name: 'TP53', annotation: '' } : undefined
  return linksFor(sample, protein)
    .map((l) => (c.key === 'protein' && l.label === 'GeneCards' ? 'GeneCards (human genes)' : linkName(l)))
    .join(', ')
}

export function OnTheFlyCitations() {
  return (
    <ul className="citations">
      <li>
        Baltoumas F.A., Zafeiropoulou S., Karatzas E., Paragkamian S., Thanati F., Iliopoulos I., Eliopoulos A.G.,
        Schneider R., Jensen L.J., Pafilis E., Pavlopoulos G.A. (2021){' '}
        <strong>
          OnTheFly<sup>2.0</sup>: a text-mining web application for automated biomedical entity recognition, document
          annotation, network and functional enrichment analysis.
        </strong>{' '}
        <em>NAR Genomics and Bioinformatics</em> 3(4):lqab090. doi:{' '}
        <ExtLink href="https://doi.org/10.1093/nargab/lqab090">10.1093/nargab/lqab090</ExtLink> · PMID:{' '}
        <ExtLink href="https://pubmed.ncbi.nlm.nih.gov/34632381/">34632381</ExtLink>
      </li>
      <li>
        Pavlopoulos G.A., Pafilis E., Kuhn M., Hooper S.D., Schneider R. (2009){' '}
        <strong>OnTheFly: a tool for automated document-based text annotation, data linking and network generation.</strong>{' '}
        <em>Bioinformatics</em> 25(7):977–978. doi:{' '}
        <ExtLink href="https://doi.org/10.1093/bioinformatics/btp081">10.1093/bioinformatics/btp081</ExtLink> · PMID:{' '}
        <ExtLink href="https://pubmed.ncbi.nlm.nih.gov/19223449/">19223449</ExtLink>
      </li>
    </ul>
  )
}

export function FlameCitations() {
  return (
    <ul className="citations">
      <li>
        Karatzas E., Baltoumas F.A., Aplakidou E., Kontou P.I., Stathopoulos P., Stefanis L., Bagos P.G., Pavlopoulos
        G.A. (2023){' '}
        <strong>
          Flame (v2.0): advanced integration and interpretation of functional enrichment results from multiple sources.
        </strong>{' '}
        <em>Bioinformatics</em> 39(8):btad490. doi:{' '}
        <ExtLink href="https://doi.org/10.1093/bioinformatics/btad490">10.1093/bioinformatics/btad490</ExtLink> · PMID:{' '}
        <ExtLink href="https://pubmed.ncbi.nlm.nih.gov/37540207/">37540207</ExtLink>
      </li>
      <li>
        Thanati F., Karatzas E., Baltoumas F.A., Stravopodis D.J., Eliopoulos A.G., Pavlopoulos G.A. (2021){' '}
        <strong>FLAME: a web tool for functional and literature enrichment analysis of multiple gene lists.</strong>{' '}
        <em>Biology</em> 10(7):665. doi:{' '}
        <ExtLink href="https://doi.org/10.3390/biology10070665">10.3390/biology10070665</ExtLink> · PMID:{' '}
        <ExtLink href="https://pubmed.ncbi.nlm.nih.gov/34356520/">34356520</ExtLink>
      </li>
    </ul>
  )
}
