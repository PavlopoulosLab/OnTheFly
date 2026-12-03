import { describe, expect, it } from 'vitest'
import { refKey } from '../types'
import { geneFile, geneRows } from './geneExport'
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
