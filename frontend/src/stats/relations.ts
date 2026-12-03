// Typed relations from trigger words: the text between two co-occurring terms is searched for verbs and phrases
// that name a relation ("inhibits", "activates", "binds", "is associated with", …). The first term is the
// subject unless the sentence is passive ("X is inhibited by Y"); negated statements ("did not activate") are
// counted separately. A simple, transparent rule-based classifier: every label can be checked in its sentence.

export type RelationType = 'inhibition' | 'activation' | 'binding' | 'regulation' | 'association' | 'treatment' | 'expression'

export interface RelationDef {
  type: RelationType
  /** e.g. "inhibits" (A inhibits B). */
  verb: string
  /** Whether the relation has a direction (A → B). */
  directed: boolean
  color: string
  pattern: RegExp
}

// Most specific first: when several triggers occur, the one closest to the second term wins.
export const RELATIONS: RelationDef[] = [
  {
    type: 'inhibition',
    verb: 'inhibits',
    directed: true,
    color: '#d1495b',
    pattern:
      /\b(inhibit\w*|suppress\w*|block\w*|reduc\w*|decreas\w*|down-?regulat\w*|attenuat\w*|repress\w*|antagoni\w*|abolish\w*|abrogat\w*|impair\w*|diminish\w*|prevent\w*|lower\w*)\b/gi,
  },
  {
    type: 'activation',
    verb: 'activates',
    directed: true,
    color: '#2a9d5c',
    pattern:
      /\b(activat\w*|induc\w*|increas\w*|enhanc\w*|up-?regulat\w*|stimulat\w*|promot\w*|potentiat\w*|trigger\w*|elevat\w*|augment\w*|amplif\w*)\b/gi,
  },
  {
    type: 'binding',
    verb: 'binds',
    directed: false,
    color: '#7b5ea7',
    pattern: /\b(bind\w*|bound|interact\w*|complex(?:es|ed)?\s+with|dimeri[sz]\w*|recruit\w*|phosphorylat\w*|ubiquitinat\w*)\b/gi,
  },
  {
    type: 'regulation',
    verb: 'regulates',
    directed: true,
    color: '#e08a1e',
    pattern: /\b(regulat\w*|modulat\w*|control\w*|mediat\w*|target\w*|depend\w*\s+on)\b/gi,
  },
  {
    type: 'treatment',
    verb: 'treats',
    directed: true,
    color: '#1d7bb8',
    pattern: /\b(treat\w*|therap\w*|alleviat\w*|ameliorat\w*|cur(?:e|es|ed|ing)|protect\w*|rescu\w*|relie\w*)\b/gi,
  },
  {
    type: 'expression',
    verb: 'expressed in',
    directed: true,
    color: '#3aa6a0',
    pattern: /\b(express\w*|detected\s+in|present\s+in|abundant\s+in|locali[sz]\w*|found\s+in)\b/gi,
  },
  {
    type: 'association',
    verb: 'associated with',
    directed: false,
    color: '#8a8f98',
    pattern: /\b(associat\w*|correlat\w*|linked|link\w*\s+(?:to|with)|implicated|related\s+to|involved\s+in|risk\s+of|caus\w*|contribut\w*)\b/gi,
  },
]

export const RELATION_BY_TYPE = Object.fromEntries(RELATIONS.map((r) => [r.type, r])) as Record<RelationType, RelationDef>

export interface RelationHit {
  type: RelationType
  /** 'forward': the first-named term acts on the second; 'backward': the other way round; 'none': undirected. */
  direction: 'forward' | 'backward' | 'none'
  negated: boolean
  /** The trigger as written in the sentence. */
  trigger: string
}

const NEGATION = /\b(not|no|neither|nor|never|failed\s+to|fails\s+to|unable\s+to|without|lack\w*\s+of)\b/i
const PASSIVE_BY = /^\s*(?:\w+\s+){0,2}?by\b/i

/**
 * The relation stated between two mentions, from the text between them (`between`, at most a few hundred
 * characters); null when no trigger is found. The first mention in the text is the grammatical subject.
 */
export function classifyBetween(between: string, after = ''): RelationHit | null {
  if (between.length > 400) return null
  let best: { def: RelationDef; index: number; word: string } | null = null
  for (const def of RELATIONS) {
    def.pattern.lastIndex = 0
    for (const m of between.matchAll(def.pattern)) {
      // the trigger closest to the second term wins (it usually governs it)
      if (!best || m.index! > best.index) best = { def, index: m.index!, word: m[0] }
    }
  }
  if (!best) return null
  const before = between.slice(0, best.index)
  const rest = between.slice(best.index + best.word.length) + after
  const negated = NEGATION.test(before.slice(-40))
  const passive = /(?:ed|en)$/i.test(best.word) && PASSIVE_BY.test(rest) && /\b(?:is|are|was|were|be|been|being)\s+(?:\w+\s+)?$/i.test(before)
  const direction = !best.def.directed ? 'none' : passive ? 'backward' : 'forward'
  return { type: best.def.type, direction, negated, trigger: best.word }
}

/** Sentence-style description, e.g. "TP53 inhibits MDM2", "MDM2 is inhibited by TP53" when backward. */
export function describeRelation(hit: RelationHit, first: string, second: string): string {
  const def = RELATION_BY_TYPE[hit.type]
  const [s, o] = hit.direction === 'backward' ? [second, first] : [first, second]
  return `${hit.negated ? 'not: ' : ''}${s} ${def.verb} ${o}`
}
