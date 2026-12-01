import { describe, expect, it } from 'vitest'
import { displayId, linksFor, sourceLink } from './links'

describe('sourceLink: every identifier links to the database that defines it', () => {
  const cases: [string, { type: number; id: string }, string][] = [
    ['Ensembl protein', { type: 9606, id: 'ENSP00000269305' }, 'https://www.ensembl.org/id/ENSP00000269305'],
    ['non-Ensembl protein (STRING)', { type: 4932, id: 'YAL001C' }, 'https://string-db.org/network/4932.YAL001C'],
    ['PubChem compound', { type: -1, id: 'CIDs00002244' }, 'https://pubchem.ncbi.nlm.nih.gov/compound/2244'],
    ['organism', { type: -2, id: '9606' }, 'https://www.ncbi.nlm.nih.gov/Taxonomy/Browser/wwwtax.cgi?id=9606'],
    ['GO term', { type: -21, id: 'GO:0006915' }, 'https://www.ebi.ac.uk/QuickGO/term/GO%3A0006915'],
    ['disease', { type: -26, id: 'DOID:3910' }, 'https://disease-ontology.org/?id=DOID%3A3910'],
    ['FYPO phenotype', { type: -29, id: 'FYPO:0000001' }, 'https://www.pombase.org/term/FYPO%3A0000001'],
    ['mammalian phenotype', { type: -36, id: 'MP:0001262' }, 'https://www.informatics.jax.org/vocab/mp_ontology/MP%3A0001262'],
    ['tissue', { type: -25, id: 'BTO:0000759' }, 'https://www.ebi.ac.uk/ols4/ontologies/bto/classes?obo_id=BTO%3A0000759'],
  ]
  it.each(cases)('%s', (_label, ref, url) => {
    expect(sourceLink(ref)?.url).toBe(url)
  })

  it('is always one of the database links of the identifier', () => {
    for (const [, ref] of cases) expect(linksFor(ref).map((l) => l.url)).toContain(sourceLink(ref)!.url)
  })

  it('shows PubChem ids as CID numbers', () => {
    expect(displayId({ type: -1, id: 'CIDm00002244' })).toBe('CID 2244')
  })
})
