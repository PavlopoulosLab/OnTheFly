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
/** A sentence ends between the two terms: the trigger belongs to another statement. */
const SENTENCE_BREAK = /[.!?;]\s+[A-Z(\d]/
/** "… by (the) " right before the second term: its agent ("inhibited by TP53", "apoptosis induced by TNF"). */
const AGENT_BY = /^\s*(?:[\w-]+\s+){0,2}?by\s+(?:the\s+|a\s+|an\s+)?$/i
/** A change of the first term in a context ("IL6 was increased in sepsis", "levels were lower in liver"). */
const CONTEXT_AFTER = /^\s+(?:in|among|during|at|within|across|after|upon|following)\b/i
/** Words a pattern catches that are not relations ("the TP53 promoter"). */
const NOT_A_TRIGGER = /^(?:promoters?|treatments?)$/i
/** Agent nouns: "EGFR inhibitor gefitinib" (gefitinib inhibits EGFR), "an inhibitor of" (forward). */
const AGENT_NOUN = /(?:ors?|ers?|ists?)$/i

interface Candidate {
  def: RelationDef
  index: number
  word: string
}

/**
 * The relation stated between two mentions, from the text between them (`between`, at most a few hundred
 * characters); null when no trigger is found. The first mention in the text is the grammatical subject unless
 * the wording says otherwise (passive "inhibited by", "X inhibitor Y", "target of", "depends on", "X expresses Y").
 * `after` (text following the second term) is accepted for compatibility and not used: an agent named after the
 * second term ("X is reduced in Y by Z") is not a relation between X and Y.
 */
export function classifyBetween(between: string, after = ''): RelationHit | null {
  void after
  if (between.length > 400 || SENTENCE_BREAK.test(between)) return null
  const found: Candidate[] = []
  for (const def of RELATIONS) {
    def.pattern.lastIndex = 0
    for (const m of between.matchAll(def.pattern)) {
      const word = m[0]
      if (NOT_A_TRIGGER.test(word)) continue
      const rest = between.slice(m.index! + word.length)
      // "increased/reduced/lower in <context>" describes the first term, not an effect on the second
      if ((def.type === 'activation' || def.type === 'inhibition') && /(?:ed|er)$/i.test(word) && CONTEXT_AFTER.test(rest)) continue
      found.push({ def, index: m.index!, word })
    }
  }
  if (found.length === 0) return null
  found.sort((x, y) => x.index - y.index)
  // The trigger closest to the second term usually governs it, except a noun that only names the second term's
  // expression/activity when a verb comes first ("TP53 increased the expression of MDM2": activation).
  let best = found[found.length - 1]
  const restOf = (c: Candidate) => between.slice(c.index + c.word.length)
  if (found.length > 1 && /(?:ion|ity|ment)s?$/i.test(best.word) && /^\s+of\s+(?:the\s+)?$/i.test(restOf(best))) best = found[found.length - 2]
  const before = between.slice(0, best.index)
  const rest = restOf(best)
  const negated = NEGATION.test(before.slice(-40))
  let backward = false
  if (/(?:ed|en)$/i.test(best.word) && AGENT_BY.test(rest)) backward = true // passive or reduced relative clause
  else if (best.def.type === 'treatment' && /ed$/i.test(best.word) && /^\s+with\b/i.test(rest)) backward = true // "patients treated with X"
  else if (AGENT_NOUN.test(best.word) && !/^promot/i.test(best.word)) backward = !/^\s+(?:of|for|to)\b/i.test(rest) // "EGFR inhibitor gefitinib"
  else if (/^targets?$/i.test(best.word) && /^\s+of\b/i.test(rest)) backward = true // "MDM2 is a target of TP53"
  else if (/^depend/i.test(best.word)) backward = true // "MDM2 depends on TP53": TP53 regulates MDM2
  else if (best.def.type === 'expression' && /^express(?:es|ing)?$/i.test(best.word)) backward = true // "HeLa cells express TP53"
  const direction = !best.def.directed ? 'none' : backward ? 'backward' : 'forward'
  return { type: best.def.type, direction, negated, trigger: best.word }
}

/** Sentence-style description, e.g. "TP53 inhibits MDM2", "MDM2 is inhibited by TP53" when backward. */
export function describeRelation(hit: RelationHit, first: string, second: string): string {
  const def = RELATION_BY_TYPE[hit.type]
  const [s, o] = hit.direction === 'backward' ? [second, first] : [first, second]
  return `${hit.negated ? 'not: ' : ''}${s} ${def.verb} ${o}`
}
