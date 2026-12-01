// Pure helpers for the Send-to-Flame panel: which selected genes go to Flame, per document and merged.

import { isGene } from '../categories'
import type { FlameList, LoadedDocument, RefKey } from '../types'
import { parseRefKey, refKey } from '../types'

export type ListMode = 'perDocument' | 'merged'

export interface DocumentGenes {
  doc: LoadedDocument
  /** Organism the document was annotated with. */
  taxid: number
  /** Gene/protein candidate keys occurring in the document (ambiguous candidates included), first mention first. */
  geneKeys: RefKey[]
}

/** Organism of an annotated document: the annotation setting, else the type of its first gene candidate. */
function taxidOf(doc: LoadedDocument): number | undefined {
  if (doc.taxid !== undefined) return doc.taxid
  for (const refs of Object.values(doc.annotation?.entities ?? {})) {
    const gene = refs.find(isGene)
    if (gene) return gene.type
  }
  return undefined
}

/** Annotated documents with the gene/protein candidates they mention, in document order. */
export function genesPerDocument(docs: LoadedDocument[]): DocumentGenes[] {
  const out: DocumentGenes[] = []
  for (const doc of docs) {
    const annotation = doc.annotation
    if (!annotation || !doc.pageTexts) continue
    const taxid = taxidOf(doc)
    if (taxid === undefined) continue
    const keys = new Set<RefKey>()
    for (const page of annotation.pages) {
      for (const m of page.matches) {
        for (const ref of annotation.entities[m.key] ?? []) if (isGene(ref)) keys.add(refKey(ref))
      }
    }
    out.push({ doc, taxid, geneKeys: [...keys] })
  }
  return out
}

/** Distinct organisms of the annotated documents, most documents first. */
export function documentOrganisms(perDoc: DocumentGenes[]): number[] {
  const counts = new Map<number, number>()
  for (const d of perDoc) counts.set(d.taxid, (counts.get(d.taxid) ?? 0) + 1)
  return [...counts].sort((a, b) => b[1] - a[1]).map(([taxid]) => taxid)
}

export interface DocumentBreakdown {
  doc: LoadedDocument
  /** Selected gene keys occurring in this document. */
  selected: RefKey[]
}

export interface FlamePlan {
  /** Per document of the chosen organism (including documents with no selected genes). */
  breakdown: DocumentBreakdown[]
  /** Distinct selected gene keys that will be sent (union over the documents of the organism). */
  genes: RefKey[]
  /** Selected gene keys that will not be sent because they are not in a document of the chosen organism. */
  skipped: RefKey[]
  /** Lists for the Flame request; empty lists are left out. */
  lists: FlameList[]
}

/** Makes names unique: "a.pdf", "a.pdf (2)", ... */
function uniqueNames(names: string[]): string[] {
  const used = new Set<string>()
  return names.map((raw) => {
    const base = raw.trim() || 'Document'
    let name = base
    for (let i = 2; used.has(name); i++) name = `${base} (${i})`
    used.add(name)
    return name
  })
}

export const MERGED_LIST_NAME = 'OnTheFly selection'

/**
 * Builds the gene lists for Flame. Only gene/protein candidates of `taxid` are considered, and only from
 * documents annotated with that organism. Gene ids are the tagger identifiers (Ensembl/STRING protein ids).
 */
export function planFlameLists(
  perDoc: DocumentGenes[],
  selected: ReadonlySet<RefKey>,
  taxid: number,
  mode: ListMode,
): FlamePlan {
  const breakdown: DocumentBreakdown[] = perDoc
    .filter((d) => d.taxid === taxid)
    .map((d) => ({ doc: d.doc, selected: d.geneKeys.filter((k) => selected.has(k)) }))

  const genes: RefKey[] = [...new Set(breakdown.flatMap((b) => b.selected))]
  const sent = new Set(genes)
  const skipped = [...selected].filter((k) => isGene(parseRefKey(k)) && !sent.has(k))

  const idsOf = (keys: RefKey[]) => keys.map((k) => parseRefKey(k).id)
  let lists: FlameList[]
  if (mode === 'merged') {
    lists = genes.length ? [{ name: MERGED_LIST_NAME, genes: idsOf(genes) }] : []
  } else {
    const nonEmpty = breakdown.filter((b) => b.selected.length > 0)
    const names = uniqueNames(nonEmpty.map((b) => b.doc.info.name))
    lists = nonEmpty.map((b, i) => ({ name: names[i], genes: idsOf(b.selected) }))
  }
  return { breakdown, genes, skipped, lists }
}
