import type { EntityRef, ProteinInfo } from './types'

export interface DbLink {
  /** Database name shown to the user, e.g. "PubChem". */
  label: string
  url: string
}

const enc = encodeURIComponent

/** OLS (EBI Ontology Lookup Service) page of an OBO term, e.g. DOID:1612 in the doid ontology. */
const ols = (ontology: string, oboId: string): DbLink => ({
  label: 'OLS',
  url: `https://www.ebi.ac.uk/ols4/ontologies/${ontology}/classes?obo_id=${enc(oboId)}`,
})

/** Database links for one entity candidate (most useful first). */
export function linksFor(ref: EntityRef, protein?: ProteinInfo): DbLink[] {
  const { type, id } = ref
  if (type > 0) {
    const links: DbLink[] = [{ label: 'STRING', url: `https://string-db.org/network/${enc(`${type}.${id}`)}` }]
    if (/^ENS[A-Z]*P\d+/.test(id)) links.push({ label: 'Ensembl', url: `https://www.ensembl.org/id/${enc(id)}` })
    const q = protein?.name ? `gene_exact:${protein.name} AND taxonomy_id:${type}` : id
    links.push({ label: 'UniProt', url: `https://www.uniprot.org/uniprotkb?query=${enc(q)}` })
    if (protein?.name && type === 9606) {
      links.push({ label: 'GeneCards', url: `https://www.genecards.org/cgi-bin/carddisp.pl?gene=${enc(protein.name)}` })
    }
    return links
  }
  switch (type) {
    case -1: {
      const cid = /^CID[ms]?0*(\d+)$/.exec(id)?.[1]
      return cid ? [{ label: 'PubChem', url: `https://pubchem.ncbi.nlm.nih.gov/compound/${cid}` }] : []
    }
    case -2:
      return [{ label: 'NCBI Taxonomy', url: `https://www.ncbi.nlm.nih.gov/Taxonomy/Browser/wwwtax.cgi?id=${enc(id)}` }]
    case -21:
    case -22:
    case -23:
      return [{ label: 'QuickGO', url: `https://www.ebi.ac.uk/QuickGO/term/${enc(id)}` }, ols('go', id)]
    case -25:
      return [ols('bto', id), { label: 'TISSUES', url: `https://tissues.jensenlab.org/Entity?type1=-25&id1=${enc(id)}` }]
    case -26:
      return [
        { label: 'Disease Ontology', url: `https://disease-ontology.org/?id=${enc(id)}` },
        ols('doid', id),
        { label: 'DISEASES', url: `https://diseases.jensenlab.org/Entity?type1=-26&id1=${enc(id)}` },
      ]
    case -27:
      return [ols('envo', id)]
    case -28:
      return [ols('apo', id)]
    case -29:
      return [{ label: 'PomBase', url: `https://www.pombase.org/term/${enc(id)}` }, ols('fypo', id)]
    case -30:
    case -36:
      return [{ label: 'MGI', url: `https://www.informatics.jax.org/vocab/mp_ontology/${enc(id)}` }, ols('mp', id)]
    case -31:
      return [ols('nbo', id)]
    default:
      return [{ label: 'OLS search', url: `https://www.ebi.ac.uk/ols4/search?q=${enc(id)}` }]
  }
}

/**
 * The page of the database that defines the identifier (the "original data source"), used to make the
 * identifier itself a link: Ensembl for Ensembl protein ids, STRING for other protein ids, PubChem for
 * compounds, NCBI Taxonomy for organisms, QuickGO for GO terms, Disease Ontology for diseases, MGI for
 * mammalian phenotypes, PomBase for FYPO, OLS for the other ontologies.
 */
export function sourceLink(ref: EntityRef, protein?: ProteinInfo): DbLink | null {
  const links = linksFor(ref, protein)
  if (ref.type > 0) return links.find((l) => l.label === 'Ensembl') ?? links[0] ?? null
  return links[0] ?? null
}

/** Human-friendly identifier: PubChem CIDs as "CID 2244", everything else unchanged. */
export function displayId(ref: EntityRef): string {
  if (ref.type === -1) {
    const cid = /^CID[ms]?0*(\d+)$/.exec(ref.id)?.[1]
    if (cid) return `CID ${cid}`
  }
  return ref.id
}
