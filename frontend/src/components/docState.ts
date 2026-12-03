// Pure helpers for the state kept in App.tsx (documents, annotation settings, selection, organisms).
import { CATEGORIES, categoryOfType, type CategoryDef } from '../categories'
import { pageInSection } from '../sections'
import {
  refKey,
  type AnnotateResponse,
  type CategoryKey,
  type DocumentSection,
  type LoadedDocument,
  type Organism,
  type RefKey,
} from '../types'

export interface AnnotationSettings {
  taxid: number
  categories: CategoryKey[]
  /** termsSignature of the custom term list (only matters when the "custom" category is on). */
  customTerms?: string
}

export function sameCategories(a: readonly CategoryKey[], b: readonly CategoryKey[]): boolean {
  if (a.length !== b.length) return false
  const set = new Set(a)
  return b.every((k) => set.has(k))
}

/** The organism a document is annotated with: its own choice, else the default (`settings.taxid`). */
export function organismOf(doc: LoadedDocument, settings: AnnotationSettings): number {
  return doc.organism ?? settings.taxid
}

/**
 * Whether a document should be (re-)annotated: its text is known and it is not annotated yet, failed, or was
 * annotated with another organism than its own, or with other categories than the current ones.
 */
export function needsAnnotation(doc: LoadedDocument, settings: AnnotationSettings): boolean {
  if (!doc.pageTexts) return false
  if (doc.status === 'annotating') return false
  if (doc.status !== 'annotated') return true
  if (doc.taxid !== organismOf(doc, settings) || !sameCategories(doc.categories ?? [], settings.categories)) return true
  return settings.categories.includes('custom') && (doc.customTerms ?? '') !== (settings.customTerms ?? '')
}

/** Annotation used when a document has no text at all (nothing to send to the tagger). */
export function emptyAnnotation(pageCount: number): AnnotateResponse {
  return {
    pages: Array.from({ length: pageCount }, () => ({ matches: [] })),
    entities: {},
    warnings: ['No text was found in this document. If it is a scanned image, OCR may not be available on this server.'],
  }
}

export const hasText = (pages: string[]) => pages.some((p) => p.trim().length > 0)

/** Gene/protein identifiers (candidates with type > 0) of annotations, grouped by organism taxid. */
export function proteinIdsByTaxid(annotations: AnnotateResponse[]): Map<number, string[]> {
  const byTaxid = new Map<number, Set<string>>()
  for (const annotation of annotations) {
    for (const refs of Object.values(annotation.entities)) {
      for (const ref of refs) {
        if (ref.type <= 0) continue
        let ids = byTaxid.get(ref.type)
        if (!ids) byTaxid.set(ref.type, (ids = new Set()))
        ids.add(ref.id)
      }
    }
  }
  return new Map([...byTaxid].map(([taxid, ids]) => [taxid, [...ids]]))
}

/** Selection keys of every entity candidate found in the documents. */
export function presentRefKeys(docs: LoadedDocument[]): Set<RefKey> {
  const keys = new Set<RefKey>()
  for (const doc of docs) {
    for (const refs of Object.values(doc.annotation?.entities ?? {})) refs.forEach((r) => keys.add(refKey(r)))
  }
  return keys
}

/** The selection without keys that no longer occur in any document (same object when nothing changes). */
export function pruneSelection(selected: Set<RefKey>, present: ReadonlySet<RefKey>): Set<RefKey> {
  for (const key of selected) {
    if (!present.has(key)) return new Set([...selected].filter((k) => present.has(k)))
  }
  return selected
}

export function toggleKeys(selected: ReadonlySet<RefKey>, keys: RefKey[], on: boolean): Set<RefKey> {
  const next = new Set(selected)
  for (const k of keys) {
    if (on) next.add(k)
    else next.delete(k)
  }
  return next
}

export function matchCount(doc: LoadedDocument): number {
  return doc.annotation?.pages.reduce((n, p) => n + p.matches.length, 0) ?? 0
}

/**
 * Highlights per category in one document, or in one of its sheets (a match counts once for each
 * category of its candidates).
 */
export function countsByCategory(
  doc: LoadedDocument | undefined,
  section?: DocumentSection | null,
): Map<CategoryKey, number> {
  const counts = new Map<CategoryKey, number>()
  if (!doc?.annotation) return counts
  const { pages, entities } = doc.annotation
  for (let p = 0; p < pages.length; p++) {
    if (!pageInSection(p, section)) continue
    for (const m of pages[p].matches) {
      const cats = new Set((entities[m.key] ?? []).map((r) => categoryOfType(r.type)?.key).filter(Boolean))
      cats.forEach((c) => counts.set(c as CategoryKey, (counts.get(c as CategoryKey) ?? 0) + 1))
    }
  }
  return counts
}

/** Categories grouped by CategoryDef.group, in the order of CATEGORIES. */
export function groupCategories(defs: CategoryDef[] = CATEGORIES): { group: CategoryDef['group']; items: CategoryDef[] }[] {
  const groups: { group: CategoryDef['group']; items: CategoryDef[] }[] = []
  for (const def of defs) {
    const g = groups.find((x) => x.group === def.group)
    if (g) g.items.push(def)
    else groups.push({ group: def.group, items: [def] })
  }
  return groups
}

/** "Species (Common) – taxid"; the common name is left out when it repeats the species name. */
export function organismLabel(o: Organism): string {
  const common = o.common && o.common !== o.species ? ` (${o.common})` : ''
  return `${o.species}${common} – ${o.taxid}`
}

/** Short name of an organism for labels: "Homo sapiens (Human)", or "NCBI taxon 1234" for a custom id. */
export function organismName(organisms: Organism[], taxid: number): string {
  const o = organisms.find((x) => x.taxid === taxid)
  if (!o) return taxid === 9606 ? 'Homo sapiens (Human)' : `NCBI taxon ${taxid}`
  return o.common && o.common !== o.species ? `${o.species} (${o.common})` : o.species
}

/** Organisms matching every word of the query (species, common name or taxid); common organisms first. */
export function filterOrganisms(organisms: Organism[], query: string): Organism[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const list = words.length
    ? organisms.filter((o) => {
        const hay = `${o.species} ${o.common} ${o.taxid}`.toLowerCase()
        return words.every((w) => hay.includes(w))
      })
    : organisms
  const rank = (o: Organism) => {
    const i = POPULAR_TAXIDS.indexOf(o.taxid)
    return i < 0 ? POPULAR_TAXIDS.length : i
  }
  return [...list].sort((a, b) => rank(a) - rank(b) || a.species.localeCompare(b.species))
}

/** Model organisms listed first in the organism picker. */
export const POPULAR_TAXIDS = [9606, 10090, 10116, 7227, 6239, 7955, 559292, 3702, 511145]

/** Server document id of a tab: copies made to compare runs have ids "<server id>~<n>". */
export const serverIdOf = (docId: string) => docId.split('~')[0]
