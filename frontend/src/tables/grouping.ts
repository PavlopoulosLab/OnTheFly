// Turns per-page tagger matches into table rows (see "Duplicates and ambiguity" in docs/ARCHITECTURE.md).
//
// - Unambiguous keys (one candidate) are grouped by identifier (`type:id`), so synonyms ("p53"/"TP53")
//   and different keys resolving to the same identifier collapse into one row.
// - Ambiguous keys (two or more candidates) are grouped by their candidate set.
// Pure functions only: no React, no I/O.

import { CATEGORIES, categoryOf } from '../categories'
import { pageInSection } from '../sections'
import type { CategoryKey, DocumentSection, EntityRef, LoadedDocument, RefKey } from '../types'
import { refKey } from '../types'

/** One highlighted match. `page` is the 0-based index into `doc.pageTexts`. */
export interface Mention {
  docId: string
  page: number
  start: number
  end: number
  key: string
  /** Exactly `doc.pageTexts[page].slice(start, end)`. */
  surface: string
}

export interface SurfaceCount {
  text: string
  count: number
}

export interface EntityGroup {
  /** Unambiguous: refKey(candidate); ambiguous: 'amb:' + sorted candidate refKeys joined by '|'. */
  id: string
  ambiguous: boolean
  /** Exactly 1 when not ambiguous. */
  candidates: EntityRef[]
  /** Distinct categories of the candidates. */
  categories: CategoryKey[]
  /** Matched texts with counts, most frequent first (ties: first seen first). */
  surfaces: SurfaceCount[]
  /** In document order (documents as given, then page, then offset). */
  mentions: Mention[]
  docIds: string[]
}

const CATEGORY_ORDER = new Map(CATEGORIES.map((c, i) => [c.key, i]))

/** A document contributes mentions only once it has both its page texts and an annotation. */
function isAnnotated(doc: LoadedDocument): doc is LoadedDocument & Required<Pick<LoadedDocument, 'pageTexts' | 'annotation'>> {
  return Boolean(doc.annotation && doc.pageTexts)
}

/** All matches of all annotated documents, in document order. Documents without annotation or page texts are skipped. */
export function collectMentions(docs: LoadedDocument[]): Mention[] {
  const out: Mention[] = []
  for (const doc of docs) {
    if (!isAnnotated(doc)) continue
    const { pageTexts, annotation } = doc
    annotation.pages.forEach((page, p) => {
      const text = pageTexts[p]
      if (text === undefined) return
      // The server sorts matches by start; sort defensively anyway (cheap, and mention order matters for "next mention").
      const matches = [...page.matches].sort((a, b) => a.start - b.start || a.end - b.end)
      for (const m of matches) {
        out.push({ docId: doc.info.id, page: p, start: m.start, end: m.end, key: m.key, surface: text.slice(m.start, m.end) })
      }
    })
  }
  return out
}

/** Normalised display form of a surface: a match can span a line break in the page text. */
export function normaliseSurface(s: string): string {
  return s.replace(/\s+/g, ' ').trim()
}

/** Distinct candidates of a key with a known category, ordered by category then id. */
function candidatesOf(refs: EntityRef[] | undefined): EntityRef[] {
  if (!refs) return []
  const seen = new Map<RefKey, EntityRef>()
  for (const r of refs) {
    if (categoryOf(r) && !seen.has(refKey(r))) seen.set(refKey(r), { type: r.type, id: r.id })
  }
  return [...seen.values()].sort(compareRefs)
}

function compareRefs(a: EntityRef, b: EntityRef): number {
  const ca = CATEGORY_ORDER.get(categoryOf(a)!.key)!
  const cb = CATEGORY_ORDER.get(categoryOf(b)!.key)!
  return ca - cb || a.type - b.type || a.id.localeCompare(b.id)
}

/** Group id of a candidate list (see EntityGroup.id). */
export function groupIdOf(candidates: EntityRef[]): string {
  if (candidates.length === 1) return refKey(candidates[0])
  return 'amb:' + candidates.map(refKey).sort().join('|')
}

/**
 * Groups the mentions of the annotated documents into table rows.
 * `scopeDocId` restricts the result to one document; null/undefined means all documents.
 * `section` (one worksheet of that document) further restricts it to mentions on the sheet's pages; it is
 * ignored when `scopeDocId` is null/undefined, since a sheet belongs to one document.
 * Groups are returned in order of their first mention.
 */
export function groupEntities(
  docs: LoadedDocument[],
  scopeDocId?: string | null,
  section?: DocumentSection | null,
): EntityGroup[] {
  const scoped = scopeDocId == null ? docs : docs.filter((d) => d.info.id === scopeDocId)
  const sheet = scopeDocId == null ? null : section ?? null

  // Candidate lists per (document, key): keys are per annotation, so two documents may use the same key differently.
  const candidateCache = new Map<LoadedDocument, Map<string, EntityRef[]>>()
  const candidatesFor = (doc: LoadedDocument, key: string): EntityRef[] => {
    let perDoc = candidateCache.get(doc)
    if (!perDoc) candidateCache.set(doc, (perDoc = new Map()))
    let c = perDoc.get(key)
    if (!c) perDoc.set(key, (c = candidatesOf(doc.annotation?.entities[key])))
    return c
  }

  interface Acc {
    group: EntityGroup
    surfaceCounts: Map<string, number>
    docIds: Set<string>
  }
  const byId = new Map<string, Acc>()

  for (const doc of scoped) {
    if (!isAnnotated(doc)) continue
    for (const m of collectMentions([doc])) {
      if (!pageInSection(m.page, sheet)) continue
      const candidates = candidatesFor(doc, m.key)
      if (candidates.length === 0) continue // unknown key or only unknown categories
      const id = groupIdOf(candidates)
      let acc = byId.get(id)
      if (!acc) {
        acc = {
          group: {
            id,
            ambiguous: candidates.length > 1,
            candidates,
            categories: [...new Set(candidates.map((c) => categoryOf(c)!.key))],
            surfaces: [],
            mentions: [],
            docIds: [],
          },
          surfaceCounts: new Map(),
          docIds: new Set(),
        }
        byId.set(id, acc)
      }
      acc.group.mentions.push(m)
      const text = normaliseSurface(m.surface)
      acc.surfaceCounts.set(text, (acc.surfaceCounts.get(text) ?? 0) + 1)
      acc.docIds.add(doc.info.id)
    }
  }

  return [...byId.values()].map(({ group, surfaceCounts, docIds }) => {
    // Map iteration order is first-seen order, and Array.prototype.sort is stable, so ties keep it.
    group.surfaces = [...surfaceCounts].map(([text, count]) => ({ text, count })).sort((a, b) => b.count - a.count)
    group.docIds = [...docIds]
    return group
  })
}

/**
 * For ambiguous groups: which of their candidates also occur as an unambiguous match in `groups`
 * (shown in the table as "also found unambiguously"). Keyed by ambiguous group id; groups without such
 * candidates are absent.
 */
export function alsoFoundUnambiguously(groups: EntityGroup[]): Map<string, Set<RefKey>> {
  const unambiguous = new Set(groups.filter((g) => !g.ambiguous).map((g) => g.id))
  const out = new Map<string, Set<RefKey>>()
  for (const g of groups) {
    if (!g.ambiguous) continue
    const hits = g.candidates.map(refKey).filter((k) => unambiguous.has(k))
    if (hits.length) out.set(g.id, new Set(hits))
  }
  return out
}

/** Mention count per document id for one group. */
export function mentionsPerDocument(group: EntityGroup): Map<string, number> {
  const out = new Map<string, number>()
  for (const m of group.mentions) out.set(m.docId, (out.get(m.docId) ?? 0) + 1)
  return out
}
