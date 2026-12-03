// Gene lists for other tools: gene symbols, Ensembl protein ids (as tagged), or a table with names,
// descriptions and counts. Only unambiguous gene/protein rows are exported; when some of them are selected,
// only the selected ones.
import { isGene } from '../categories'
import type { GeneMapping } from '../api'
import type { ProteinInfo, RefKey } from '../types'
import { refKey } from '../types'
import { csvCell, type EntityRow } from './rows'

export type GeneFormat = 'symbols' | 'ensembl' | 'table'
/** Formats that need the g:Profiler mapping. */
export type MappedGeneFormat = 'entrez' | 'uniprot' | 'hgnc' | 'mapped' | 'orthologs'

export interface GeneExportRow {
  key: RefKey
  taxid: number
  id: string
  symbol: string
  description: string
  mentions: number
  documents: string[]
}

/** The unambiguous gene rows of `rows` (the selected ones when any is selected), most mentioned first. */
export function geneRows(rows: EntityRow[], selected: ReadonlySet<RefKey>, proteinInfo: Record<string, ProteinInfo>): {
  rows: GeneExportRow[]
  onlySelected: boolean
} {
  const genes = rows
    .filter((r) => !r.group.ambiguous && isGene(r.group.candidates[0]))
    .map((r) => {
      const ref = r.group.candidates[0]
      const info = proteinInfo[ref.id]
      return {
        key: refKey(ref),
        taxid: ref.type,
        id: ref.id,
        symbol: info?.name || r.name,
        description: info?.annotation ?? '',
        mentions: r.mentionCount,
        documents: r.docCounts.map((d) => d.name),
      }
    })
  const chosen = genes.filter((g) => selected.has(g.key))
  const out = chosen.length > 0 ? chosen : genes
  return { rows: [...out].sort((a, b) => b.mentions - a.mentions || a.symbol.localeCompare(b.symbol)), onlySelected: chosen.length > 0 }
}

/** File contents and name for a format. */
export function geneFile(rows: GeneExportRow[], format: GeneFormat, base: string): { name: string; type: string; data: string } {
  if (format === 'symbols') {
    return { name: `${base}_gene_symbols.txt`, type: 'text/plain', data: [...new Set(rows.map((r) => r.symbol))].join('\n') + '\n' }
  }
  if (format === 'ensembl') {
    return { name: `${base}_ensembl_proteins.txt`, type: 'text/plain', data: rows.map((r) => r.id).join('\n') + '\n' }
  }
  // Tab-separated; cells are guarded against spreadsheet formulas like the CSV export.
  const cell = (v: string | number) => csvCell(v).replace(/^"|"$/g, '').replace(/\t/g, ' ')
  const lines = [
    ['Symbol', 'Ensembl protein', 'Description', 'Mentions', 'Documents'].join('\t'),
    ...rows.map((r) => [r.symbol, r.id, r.description, r.mentions, r.documents.join('; ')].map(cell).join('\t')),
  ]
  return { name: `${base}_genes.tsv`, type: 'text/tab-separated-values', data: lines.join('\n') + '\n' }
}

/** Organisms offered for orthologs (NCBI taxonomy ids, all supported by g:Profiler). */
export const ORTHOLOG_ORGANISMS: { taxid: number; name: string }[] = [
  { taxid: 9606, name: 'Human' },
  { taxid: 10090, name: 'Mouse' },
  { taxid: 10116, name: 'Rat' },
  { taxid: 7955, name: 'Zebrafish' },
  { taxid: 7227, name: 'Fruit fly' },
  { taxid: 6239, name: 'C. elegans' },
  { taxid: 559292, name: 'Yeast (S. cerevisiae)' },
  { taxid: 3702, name: 'Arabidopsis' },
  { taxid: 9031, name: 'Chicken' },
  { taxid: 9913, name: 'Cattle' },
  { taxid: 9823, name: 'Pig' },
]

/** The organism with most genes among the rows: mapping works for one organism at a time. */
export function mainTaxid(rows: GeneExportRow[]): { taxid: number | null; rows: GeneExportRow[]; others: number } {
  const counts = new Map<number, number>()
  for (const r of rows) counts.set(r.taxid, (counts.get(r.taxid) ?? 0) + 1)
  const taxid = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null
  const same = rows.filter((r) => r.taxid === taxid)
  return { taxid, rows: same, others: rows.length - same.length }
}

/** A mapped gene list or table. Genes without a mapping are listed in the tables (empty cells), not in the lists. */
export function mappedGeneFile(
  rows: GeneExportRow[],
  genes: Record<string, GeneMapping>,
  format: MappedGeneFormat,
  base: string,
  orthologName = '',
): { name: string; type: string; data: string } {
  // Keys are the ids as sent (STRING ids without the taxid; some contain dots, e.g. AT1G01010.1).
  const of = (r: GeneExportRow) => genes[r.id]
  const cell = (v: string | number) => csvCell(v).replace(/^"|"$/g, '').replace(/\t/g, ' ')
  const list = (values: string[], name: string) => ({
    name: `${base}_${name}.txt`,
    type: 'text/plain',
    data: [...new Set(values)].join('\n') + '\n',
  })
  if (format === 'entrez') return list(rows.flatMap((r) => of(r)?.entrez ?? []), 'entrez_ids')
  if (format === 'uniprot') return list(rows.flatMap((r) => of(r)?.uniprot ?? []), 'uniprot_ids')
  if (format === 'hgnc') return list(rows.flatMap((r) => of(r)?.hgnc ?? []), 'hgnc_ids')
  if (format === 'orthologs') {
    const slug = orthologName.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'orthologs'
    const lines = [
      ['Symbol', 'Ensembl protein', 'Entrez Gene', `${orthologName} ortholog symbol`, `${orthologName} ortholog Ensembl gene`, 'Mentions'].join('\t'),
      ...rows.flatMap((r) => {
        const m = of(r)
        const orth = m?.orthologs.length ? m.orthologs : [{ symbol: '', gene: '' }]
        return orth.map((o) => [r.symbol, r.id, (m?.entrez ?? []).join(';'), o.symbol, o.gene, r.mentions].map(cell).join('\t'))
      }),
    ]
    return { name: `${base}_orthologs_${slug}.tsv`, type: 'text/tab-separated-values', data: lines.join('\n') + '\n' }
  }
  const lines = [
    ['Symbol', 'Ensembl protein', 'Entrez Gene', 'UniProt', 'HGNC', 'Description', 'Mentions', 'Documents'].join('\t'),
    ...rows.map((r) => {
      const m = of(r)
      return [r.symbol, r.id, (m?.entrez ?? []).join(';'), (m?.uniprot ?? []).join(';'), (m?.hgnc ?? []).join(';'), r.description || m?.description || '', r.mentions, r.documents.join('; ')]
        .map(cell)
        .join('\t')
    }),
  ]
  return { name: `${base}_genes_mapped.tsv`, type: 'text/tab-separated-values', data: lines.join('\n') + '\n' }
}
