// Pure helpers for the Send-to-Flame panel: which documents/sheets can be sent ("targets"), how many selected
// genes each holds, and the gene lists of one Flame request (one list per ticked target, or one merged list).

import { isGene } from '../categories'
import { sectionsOf, targetName } from '../sections'
import type { DocumentSection, FlameList, LoadedDocument, RefKey } from '../types'
import { parseRefKey, refKey } from '../types'

export type ListMode = 'perTarget' | 'merged'

/** Flame's limits, enforced by the OnTheFly server too (backend/onthefly/flame.py). */
export const FLAME_MAX_LISTS = 10
export const FLAME_MAX_IDS_PER_LIST = 20_000
/** Longer list names are shortened (the server would cut them at this length). */
export const FLAME_MAX_NAME_CHARS = 60

export const MERGED_LIST_NAME = 'OnTheFly selection'

/** Something that can become one Flame list: an annotated document, or one sheet of an annotated workbook. */
export interface FlameTarget {
  /** Stable id: the document id, or `${docId}#${sheetIndex}` for a sheet. */
  id: string
  doc: LoadedDocument
  /** The worksheet, or null for a whole (non-spreadsheet) document. */
  section: DocumentSection | null
  /** "file.pdf" or "file.xlsx › Sheet1" (see sections.ts). */
  name: string
  /** Organism the document was annotated with. */
  taxid: number
  /** Gene/protein candidate keys mentioned in the target (ambiguous candidates included), first mention first. */
  geneKeys: RefKey[]
}

/** The targets of one document: one for a plain document, one per sheet for a workbook. */
export interface TargetDocument {
  doc: LoadedDocument
  /** True for a workbook with sheets (its sheets are toggled together by a parent checkbox). */
  isWorkbook: boolean
  targets: FlameTarget[]
}

/** Targets grouped by organism (Flame analyses one organism at a time). */
export interface OrganismGroup {
  taxid: number
  documents: TargetDocument[]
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

/** Gene candidate keys mentioned on pages first..last (inclusive), first mention first. */
function geneKeysOnPages(doc: LoadedDocument, first: number, last: number): RefKey[] {
  const annotation = doc.annotation!
  const keys = new Set<RefKey>()
  const end = Math.min(last, annotation.pages.length - 1)
  for (let p = Math.max(0, first); p <= end; p++) {
    for (const m of annotation.pages[p].matches) {
      for (const ref of annotation.entities[m.key] ?? []) if (isGene(ref)) keys.add(refKey(ref))
    }
  }
  return [...keys]
}

/**
 * Every annotated document, in document order, with its targets: the document itself, or each of its
 * worksheets (from DocumentInfo.sections) for a spreadsheet.
 */
export function flameTargets(docs: LoadedDocument[]): TargetDocument[] {
  const out: TargetDocument[] = []
  for (const doc of docs) {
    if (!doc.annotation || !doc.pageTexts) continue
    const taxid = taxidOf(doc)
    if (taxid === undefined) continue
    const sections = sectionsOf(doc.info)
    if (sections.length > 0) {
      out.push({
        doc,
        isWorkbook: true,
        targets: sections.map((section, i) => ({
          id: `${doc.info.id}#${i}`,
          doc,
          section,
          name: targetName(doc.info, section),
          taxid,
          geneKeys: geneKeysOnPages(doc, section.firstPage, section.lastPage),
        })),
      })
    } else {
      out.push({
        doc,
        isWorkbook: false,
        targets: [
          {
            id: doc.info.id,
            doc,
            section: null,
            name: targetName(doc.info, null),
            taxid,
            geneKeys: geneKeysOnPages(doc, 0, doc.annotation.pages.length - 1),
          },
        ],
      })
    }
  }
  return out
}

/** All targets of the documents, flattened in display order. */
export function allTargets(documents: TargetDocument[]): FlameTarget[] {
  return documents.flatMap((d) => d.targets)
}

/** Documents grouped by the organism they were annotated with, in order of first appearance. */
export function groupByOrganism(documents: TargetDocument[]): OrganismGroup[] {
  const groups = new Map<number, OrganismGroup>()
  for (const d of documents) {
    const taxid = d.targets[0].taxid
    let g = groups.get(taxid)
    if (!g) groups.set(taxid, (g = { taxid, documents: [] }))
    g.documents.push(d)
  }
  return [...groups.values()]
}

/** Selected gene keys occurring in a target, first mention first. */
export function selectedGenesOf(target: FlameTarget, selected: ReadonlySet<RefKey>): RefKey[] {
  return target.geneKeys.filter((k) => selected.has(k))
}

/** Which genes a list holds: the user's selection, or every gene recognised unambiguously in the target. */
export type GeneSource = 'selected' | 'recognised'

const unambiguousCache = new WeakMap<object, ReadonlySet<RefKey>>()

/** Genes a document names unambiguously (a match with exactly one candidate, a gene/protein). */
function unambiguousGenes(doc: LoadedDocument): ReadonlySet<RefKey> {
  const entities = doc.annotation?.entities
  if (!entities) return new Set()
  let set = unambiguousCache.get(entities)
  if (!set) {
    const keys = new Set<RefKey>()
    for (const refs of Object.values(entities)) if (refs.length === 1 && isGene(refs[0])) keys.add(refKey(refs[0]))
    unambiguousCache.set(entities, (set = keys))
  }
  return set
}

/** Genes recognised unambiguously in a target (as the per-document "Send to Flame" sends when nothing is selected). */
export function recognisedGenesOf(target: FlameTarget): RefKey[] {
  const ok = unambiguousGenes(target.doc)
  return target.geneKeys.filter((k) => ok.has(k))
}

/** The genes a target contributes under a gene source. */
export function genesOfTarget(target: FlameTarget, source: GeneSource, selected: ReadonlySet<RefKey>): RefKey[] {
  return source === 'recognised' ? recognisedGenesOf(target) : selectedGenesOf(target, selected)
}

/**
 * Organism to tick by default: the one whose targets hold the most selected genes, then the one with the
 * most targets, then the first. Undefined when there are no targets.
 */
export function defaultOrganism(targets: FlameTarget[], selected: ReadonlySet<RefKey>): number | undefined {
  const score = new Map<number, { genes: Set<RefKey>; targets: number; order: number }>()
  targets.forEach((t, order) => {
    let s = score.get(t.taxid)
    if (!s) score.set(t.taxid, (s = { genes: new Set(), targets: 0, order }))
    s.targets++
    for (const k of selectedGenesOf(t, selected)) s.genes.add(k)
  })
  return [...score]
    .sort(([, a], [, b]) => b.genes.size - a.genes.size || b.targets - a.targets || a.order - b.order)
    .map(([taxid]) => taxid)[0]
}

/** Shortens a list name to Flame's limit, keeping its start and end (the end holds the sheet name). */
export function shortenName(name: string, max = FLAME_MAX_NAME_CHARS): string {
  const clean = name.replace(/\s+/g, ' ').trim()
  if (clean.length <= max) return clean
  const head = Math.ceil((max - 1) / 2)
  const tail = max - 1 - head
  return `${clean.slice(0, head).trimEnd()}…${clean.slice(clean.length - tail).trimStart()}`
}

/** Unique list names within Flame's length limit: "a.pdf", "a.pdf (2)", ... */
export function uniqueNames(names: string[], max = FLAME_MAX_NAME_CHARS): string[] {
  const used = new Set<string>()
  return names.map((raw) => {
    const base = shortenName(raw, max) || 'Document'
    let name = base
    for (let i = 2; used.has(name.toLowerCase()) || name.toLowerCase() === 'organism'; i++) {
      const suffix = ` (${i})`
      name = shortenName(base, max - suffix.length) + suffix
    }
    used.add(name.toLowerCase())
    return name
  })
}

export interface PlannedList extends FlameList {
  /** Targets the list was built from (one, or every ticked target for the merged list). */
  targets: FlameTarget[]
}

/** A list chosen outside the document rows, e.g. an intersection picked in the UpSet plot. */
export interface ExtraList {
  id: string
  name: string
  genes: RefKey[]
  taxid: number
  /** The documents/sheets it was computed from. */
  members: FlameTarget[]
}

export interface FlamePlan {
  /** Ticked targets that hold at least one selected gene, in display order. These are sent. */
  ticked: FlameTarget[]
  /** Ticked extra lists (intersections) that hold genes. These are sent too. */
  extras: ExtraList[]
  /** Distinct organisms of the ticked targets; more than one means the request cannot be sent. */
  taxids: number[]
  /** The organism of the request when the ticked targets share one. */
  taxid: number | undefined
  /** Distinct selected gene keys that will be sent (union over the ticked targets). */
  genes: RefKey[]
  /** Selected gene keys that are in none of the ticked targets, so they will not be sent. */
  notSent: RefKey[]
  /** Lists for the Flame request (empty lists are left out). */
  lists: PlannedList[]
  /** Lists over Flame's per-list limit. */
  oversized: PlannedList[]
  /** More lists than Flame accepts in one request. */
  tooManyLists: boolean
}

/**
 * Builds the lists of one Flame request from the ticked targets. A target counts only when it holds at
 * least one gene of the chosen source (selected genes, or all recognised genes). Gene ids are the tagger
 * identifiers (Ensembl/STRING protein ids).
 */
export function planFlameLists(
  targets: FlameTarget[],
  selected: ReadonlySet<RefKey>,
  tickedIds: ReadonlySet<string>,
  mode: ListMode,
  source: GeneSource = 'selected',
  extraLists: ExtraList[] = [],
): FlamePlan {
  const perTarget = targets
    .filter((t) => tickedIds.has(t.id))
    .map((t) => ({ target: t, genes: genesOfTarget(t, source, selected) }))
    .filter((x) => x.genes.length > 0)
  const ticked = perTarget.map((x) => x.target)
  const extras = extraLists.filter((x) => x.genes.length > 0)
  const taxids = [...new Set([...ticked.map((t) => t.taxid), ...extras.map((x) => x.taxid)])]
  const genes = [...new Set([...perTarget.flatMap((x) => x.genes), ...extras.flatMap((x) => x.genes)])]
  const sent = new Set(genes)
  // Selected genes left out (only meaningful when the lists hold the selection).
  const notSent = source === 'selected' ? [...selected].filter((k) => isGene(parseRefKey(k)) && !sent.has(k)) : []

  const idsOf = (keys: RefKey[]) => keys.map((k) => parseRefKey(k).id)
  let lists: PlannedList[]
  if (mode === 'merged') {
    const from = [...new Set([...ticked, ...extras.flatMap((x) => x.members)])]
    lists = genes.length ? [{ name: MERGED_LIST_NAME, genes: idsOf(genes), targets: from }] : []
  } else {
    const names = uniqueNames([...ticked.map((t) => t.name), ...extras.map((x) => x.name)])
    lists = [
      ...perTarget.map((x, i) => ({ name: names[i], genes: idsOf(x.genes), targets: [x.target] })),
      ...extras.map((x, i) => ({ name: names[perTarget.length + i], genes: idsOf(x.genes), targets: x.members })),
    ]
  }
  return {
    ticked,
    extras,
    taxids,
    taxid: taxids.length === 1 ? taxids[0] : undefined,
    genes,
    notSent,
    lists,
    oversized: lists.filter((l) => l.genes.length > FLAME_MAX_IDS_PER_LIST),
    tooManyLists: lists.length > FLAME_MAX_LISTS,
  }
}

/** The request body for POST /api/flame (without the UI-only fields). */
export function flameRequestLists(plan: FlamePlan): FlameList[] {
  return plan.lists.map(({ name, genes }) => ({ name, genes }))
}
