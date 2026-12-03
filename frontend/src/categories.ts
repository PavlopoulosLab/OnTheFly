import type { CategoryKey, EntityRef } from './types'

export interface CategoryDef {
  key: CategoryKey
  /** Tagger entity type code; proteins use the organism's taxid instead (code 0 here). */
  code: number
  label: string
  /** Highlight colour (same palette as OnTheFly 2.0). */
  color: string
  /** Legend group shown to users. */
  group:
    | 'Genes/proteins'
    | 'Chemicals'
    | 'Organisms'
    | 'Gene Ontology'
    | 'Tissues'
    | 'Diseases & phenotypes'
    | 'Environments'
    | 'Custom terms'
}

export const CATEGORIES: CategoryDef[] = [
  { key: 'protein', code: 0, label: 'Gene / protein', color: '#FB8072', group: 'Genes/proteins' },
  { key: 'chemical', code: -1, label: 'Chemical compound', color: '#FDB462', group: 'Chemicals' },
  { key: 'organism', code: -2, label: 'Organism', color: '#FFFFB3', group: 'Organisms' },
  { key: 'go_bp', code: -21, label: 'GO biological process', color: '#D9D9D9', group: 'Gene Ontology' },
  { key: 'go_cc', code: -22, label: 'GO cellular component', color: '#D9D9D9', group: 'Gene Ontology' },
  { key: 'go_mf', code: -23, label: 'GO molecular function', color: '#D9D9D9', group: 'Gene Ontology' },
  { key: 'tissue', code: -25, label: 'Tissue', color: '#8DD3C7', group: 'Tissues' },
  { key: 'disease', code: -26, label: 'Disease', color: '#80B1D3', group: 'Diseases & phenotypes' },
  { key: 'environment', code: -27, label: 'Environment (ENVO)', color: '#B3DE69', group: 'Environments' },
  { key: 'apo', code: -28, label: 'APO phenotype', color: '#80B1D3', group: 'Diseases & phenotypes' },
  { key: 'fypo', code: -29, label: 'FYPO phenotype', color: '#80B1D3', group: 'Diseases & phenotypes' },
  { key: 'mpheno', code: -30, label: 'MPheno phenotype', color: '#80B1D3', group: 'Diseases & phenotypes' },
  { key: 'nbo', code: -31, label: 'NBO behaviour', color: '#80B1D3', group: 'Diseases & phenotypes' },
  { key: 'mammalian_phenotype', code: -36, label: 'Mammalian phenotype', color: '#80B1D3', group: 'Diseases & phenotypes' },
  // The user's own terms (customTerms.ts), matched in the browser; not sent to the tagger.
  { key: 'custom', code: -1000, label: 'Custom term', color: '#CDB4F5', group: 'Custom terms' },
]

/** Categories the JensenLab tagger handles (everything but the custom terms). */
export const taggerCategories = (keys: readonly CategoryKey[]) => keys.filter((k) => k !== 'custom')

export const CATEGORY_BY_KEY: Record<CategoryKey, CategoryDef> = Object.fromEntries(
  CATEGORIES.map((c) => [c.key, c]),
) as Record<CategoryKey, CategoryDef>

const BY_CODE = new Map(CATEGORIES.filter((c) => c.code !== 0).map((c) => [c.code, c]))

/** Category of a tagger type code: positive codes are proteins of that organism. Unknown codes → undefined. */
export function categoryOfType(type: number): CategoryDef | undefined {
  return type > 0 ? CATEGORY_BY_KEY.protein : BY_CODE.get(type)
}

export function categoryOf(ref: EntityRef): CategoryDef | undefined {
  return categoryOfType(ref.type)
}

export function isGene(ref: EntityRef): boolean {
  return ref.type > 0
}

/** Default selection in the annotation options: everything. */
export const DEFAULT_CATEGORIES: CategoryKey[] = CATEGORIES.map((c) => c.key)

/** Default organism: human. */
export const DEFAULT_TAXID = 9606
