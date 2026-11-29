// A "gap" is a question customers asked that the knowledge could not answer well. The database groups questions
// by this key (migration 154), so the same key is used when one is marked answered or dismissed.

export type GapKind = 'no_match' | 'unverified' | 'weak'

export interface KnowledgeGap {
  question: string
  count: number
  agent_id: string | null
  kind: GapKind
}

/** Same normalisation as the SQL: lower(btrim(question)), at most 300 characters. null if nothing is left. */
export function gapKey(question: string): string | null {
  const k = question.trim().toLowerCase().slice(0, 300)
  return k.length > 0 ? k : null
}
