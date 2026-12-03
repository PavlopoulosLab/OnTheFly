import { describe, expect, it } from 'vitest'
import { CATEGORIES } from '../categories'
import { groupEntities } from './grouping'
import { buildRows } from './rows'
import { CATEGORY_GROUPS, csvFileName, rowInTab, tabCategories, tabSlug, tabsFor } from './tabs'
import { ASPIRIN, CANCER, MT_CO2, PTGS2, TP53, makeDoc } from './testDocs'

function rowsOf() {
  const doc = makeDoc(
    'a',
    ['TP53 COX-2 aspirin ASA cancer'],
    { TP53: 'p', 'COX-2': 'amb', aspirin: 'c', ASA: 'mix', cancer: 'd' },
    { p: [TP53], amb: [PTGS2, MT_CO2], c: [ASPIRIN], mix: [ASPIRIN, CANCER], d: [CANCER] },
  )
  return buildRows(groupEntities([doc]), [doc], {})
}

describe('tabs', () => {
  it('lists the category groups once each, in CATEGORIES order', () => {
    expect(CATEGORY_GROUPS).toEqual([
      'Genes/proteins',
      'Chemicals',
      'Organisms',
      'Gene Ontology',
      'Tissues',
      'Diseases & phenotypes',
      'Environments',
      'Custom terms',
    ])
    expect(tabCategories('all').size).toBe(CATEGORIES.length)
    expect([...tabCategories('Gene Ontology')]).toEqual(['go_bp', 'go_cc', 'go_mf'])
    expect(tabCategories('Diseases & phenotypes').has('mammalian_phenotype')).toBe(true)
  })

  it('builds All plus the groups with matches; ambiguous rows count in every group of their candidates', () => {
    const rows = rowsOf()
    expect(tabsFor(rows).map((t) => [t.id, t.count])).toEqual([
      ['all', 5],
      ['Genes/proteins', 2],
      ['Chemicals', 2],
      ['Diseases & phenotypes', 2],
    ])
    expect(tabsFor(rows)[1].color).toBe('#FB8072')
    const asa = rows.find((r) => r.name === 'ASA')!
    expect(rowInTab(asa, 'Chemicals')).toBe(true)
    expect(rowInTab(asa, 'Diseases & phenotypes')).toBe(true)
    expect(rowInTab(asa, 'Genes/proteins')).toBe(false)
    expect(rowInTab(asa, 'all')).toBe(true)
    expect(tabsFor([])).toEqual([{ id: 'all', label: 'All sources', count: 0 }])
  })

  it('names CSV files onthefly_<scope>_<tab>.csv', () => {
    expect(tabSlug('Genes/proteins')).toBe('genes')
    expect(tabSlug('Diseases & phenotypes')).toBe('diseases_phenotypes')
    expect(tabSlug('Gene Ontology')).toBe('gene_ontology')
    expect(csvFileName('all documents', 'Genes/proteins')).toBe('onthefly_all_documents_genes.csv')
    expect(csvFileName('paper (v2).pdf', 'all')).toBe('onthefly_paper_v2.pdf_all.csv')
    expect(csvFileName('data.xlsx › Sheet 1', 'Chemicals')).toBe('onthefly_data.xlsx_Sheet_1_chemicals.csv')
    expect(csvFileName('***', 'Tissues')).toBe('onthefly_document_tissues.csv')
  })
})
