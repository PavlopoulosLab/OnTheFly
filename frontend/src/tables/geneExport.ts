// Gene lists for other tools: gene symbols, Ensembl protein ids (as tagged), or a table with names,
// descriptions and counts. Only unambiguous gene/protein rows are exported; when some of them are selected,
// only the selected ones.
import { isGene } from '../categories'
import type { ProteinInfo, RefKey } from '../types'
import { refKey } from '../types'
import { csvCell, type EntityRow } from './rows'

export type GeneFormat = 'symbols' | 'ensembl' | 'table'

export interface GeneExportRow {
  key: RefKey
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
