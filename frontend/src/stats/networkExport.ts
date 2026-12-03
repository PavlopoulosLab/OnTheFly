// The network on screen as plain data, for other tools: nodes with their entity-type group (used as NORMA
// annotation groups and as Arena3Dweb layers), links with their weights.
import { CATEGORIES, CATEGORY_BY_KEY } from '../categories'
import type { EntityRow } from '../tables/rows'
import type { CoEdge } from './network'
import { RELATION_BY_TYPE } from './relations'

export interface ExportNode {
  /** Unique label (the term's name; made unique when two terms share a name). */
  name: string
  /** Entity-type group, e.g. "Genes/proteins". */
  group: string
  color: string
  mentions: number
}

export interface ExportEdge {
  source: string
  target: string
  /** Co-occurrences. */
  weight: number
  dice: number
  /** The relation stated most often in the sentences (e.g. "inhibits"), or "co-occurrence". */
  relation: string
}

export interface ExportNetwork {
  nodes: ExportNode[]
  edges: ExportEdge[]
  groups: { name: string; color: string }[]
}

export function exportNetwork(nodes: EntityRow[], edges: CoEdge[]): ExportNetwork {
  const used = new Map<string, number>()
  const nameOf = new Map<string, string>()
  for (const r of nodes) {
    const base = r.name.replace(/[\t\r\n]+/g, ' ').trim() || r.group.id
    const n = (used.get(base.toLowerCase()) ?? 0) + 1
    used.set(base.toLowerCase(), n)
    nameOf.set(r.group.id, n === 1 ? base : `${base} (${n})`)
  }
  const groupOf = (r: EntityRow) => (r.group.categories.length > 1 ? 'Ambiguous' : CATEGORY_BY_KEY[r.group.categories[0]].group)
  const colorOf = (r: EntityRow) => (r.group.categories.length > 1 ? '#9aa5b1' : CATEGORY_BY_KEY[r.group.categories[0]].color)
  const outNodes = nodes.map((r) => ({ name: nameOf.get(r.group.id)!, group: groupOf(r), color: colorOf(r), mentions: r.mentionCount }))
  const order = [...new Set(CATEGORIES.map((c) => c.group as string)), 'Ambiguous']
  const groups = order
    .filter((g) => outNodes.some((n) => n.group === g))
    .map((g) => ({ name: g, color: outNodes.find((n) => n.group === g)!.color }))
  return {
    nodes: outNodes,
    edges: edges
      .filter((e) => nameOf.has(e.a) && nameOf.has(e.b))
      .map((e) => {
        // A relation stated mostly from b to a is sent as b → a.
        const flip = e.main?.direction === 'ba'
        return {
          source: nameOf.get(flip ? e.b : e.a)!,
          target: nameOf.get(flip ? e.a : e.b)!,
          weight: e.weight,
          dice: Number(e.dice.toFixed(4)),
          relation: e.main ? RELATION_BY_TYPE[e.main.type].verb : 'co-occurrence',
        }
      }),
    groups,
  }
}
