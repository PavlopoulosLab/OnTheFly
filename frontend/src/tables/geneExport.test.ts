import { describe, expect, it } from 'vitest'
import { refKey } from '../types'
import { geneFile, geneRows, mainTaxid, mappedGeneFile } from './geneExport'
import { groupEntities } from './grouping'
import { buildRows } from './rows'
import { ASPIRIN, MT_CO2, PTGS2, TP53, makeDoc } from './testDocs'

const doc = makeDoc(
  'd',
  ['TP53 and TP53, PTGS2, COX-2 and aspirin; =cmd'],
  { TP53: 'p', PTGS2: 'x', 'COX-2': 'amb', aspirin: 'c' },
  { p: [TP53], x: [PTGS2], amb: [PTGS2, MT_CO2], c: [ASPIRIN] },
)
const info = { [TP53.id]: { id: TP53.id, name: 'TP53', annotation: 'Cellular tumor antigen p53' } }
const rows = buildRows(groupEntities([doc], 'd', null), [doc], info)

describe('gene list export', () => {
  it('exports unambiguous genes, most mentioned first, or only the selected ones', () => {
    const all = geneRows(rows, new Set(), info)
    expect(all.onlySelected).toBe(false)
    expect(all.rows.map((r) => r.id)).toEqual([TP53.id, PTGS2.id]) // no chemical, no ambiguous COX-2
    const sel = geneRows(rows, new Set([refKey(PTGS2)]), info)
    expect(sel.onlySelected).toBe(true)
    expect(sel.rows.map((r) => r.id)).toEqual([PTGS2.id])
  })

  it('writes symbols, Ensembl ids and a TSV table', () => {
    const { rows: genes } = geneRows(rows, new Set(), info)
    expect(geneFile(genes, 'symbols', 'x').data).toBe('TP53\nPTGS2\n')
    expect(geneFile(genes, 'ensembl', 'x')).toMatchObject({ name: 'x_ensembl_proteins.txt', data: `${TP53.id}\n${PTGS2.id}\n` })
    const tsv = geneFile(genes, 'table', 'x').data.split('\n')
    expect(tsv[0]).toBe('Symbol\tEnsembl protein\tDescription\tMentions\tDocuments')
    expect(tsv[1]).toBe(`TP53\t${TP53.id}\tCellular tumor antigen p53\t2\td.pdf`)
  })
})

describe('mapped gene files', () => {
  const rows = [
    { key: '9606:ENSP1' as never, taxid: 9606, id: 'ENSP1', symbol: 'TP53', description: '', mentions: 3, documents: ['a'] },
    { key: '9606:ENSP2' as never, taxid: 9606, id: 'ENSP2', symbol: 'XYZ', description: '', mentions: 1, documents: ['a'] },
    { key: '10090:ENSMUSP1' as never, taxid: 10090, id: 'ENSMUSP1', symbol: 'Trp53', description: '', mentions: 1, documents: ['b'] },
  ]
  const genes = {
    ENSP1: { entrez: ['7157'], uniprot: ['P04637'], hgnc: ['HGNC:11998'], symbol: 'TP53', description: 'tumor protein p53', orthologs: [{ gene: 'ENSMUSG1', symbol: 'Trp53' }] },
    ENSP2: { entrez: [], uniprot: [], hgnc: [], symbol: '', description: '', orthologs: [] },
  }
  it('keeps the main organism', () => {
    const m = mainTaxid(rows)
    expect(m.taxid).toBe(9606)
    expect(m.rows).toHaveLength(2)
    expect(m.others).toBe(1)
  })
  it('writes id lists and tables', () => {
    const main = mainTaxid(rows).rows
    expect(mappedGeneFile(main, genes, 'entrez', 'x')).toMatchObject({ name: 'x_entrez_ids.txt', data: '7157\n' })
    expect(mappedGeneFile(main, genes, 'hgnc', 'x').data).toBe('HGNC:11998\n')
    const table = mappedGeneFile(main, genes, 'mapped', 'x').data.split('\n')
    expect(table[1]).toBe('TP53\tENSP1\t7157\tP04637\tHGNC:11998\ttumor protein p53\t3\ta')
    expect(table[2].startsWith('XYZ\tENSP2\t\t\t\t')).toBe(true)
    const orth = mappedGeneFile(main, genes, 'orthologs', 'x', 'Mouse')
    expect(orth.name).toBe('x_orthologs_mouse.tsv')
    expect(orth.data.split('\n')[1]).toBe('TP53\tENSP1\t7157\tTrp53\tENSMUSG1\t3')
  })
})
