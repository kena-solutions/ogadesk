// Finding repeated knowledge. No server imports: the browser uses it too.

import type { QaPair } from './qa'

/** Similar Q&A pairs: the lowest cosine similarity worth showing for review. */
export const DUPLICATE_MIN_SIMILARITY = 0.9

/**
 * Text reduced to what matters for "is this the same?": case, spacing and punctuation are ignored.
 * Symbols, percent signs and minus signs stay, so "$10", "€10", "10%" and "-10" remain different.
 */
export function normalizeText(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/(?!%|-\p{N})\p{P}/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export const pairKey = (p: QaPair) => `${normalizeText(p.question)}\u0000${normalizeText(p.answer)}`

/** One Q&A pair in the library. */
export interface PairCopy extends QaPair {
  documentId: string
  /** Position in its document, which is also its chunk_index. */
  index: number
  sourceId: string
  sourceName: string
  editable: boolean
  /** Agents that only reach it through a link to this source. */
  agentIds: string[]
}

export interface PairGroup {
  kind: 'identical' | 'similar'
  copies: PairCopy[]
}

export const copyId = (c: { documentId: string; index: number }) => `${c.documentId}:${c.index}`

/**
 * Group copies that say the same thing: identical text, the same question, or one of the `similar` links
 * (pairs of copy ids found by meaning). Only groups of two or more are returned.
 */
export function groupPairs(copies: PairCopy[], similar: [string, string][] = []): PairGroup[] {
  const parent = new Map(copies.map((c) => [copyId(c), copyId(c)]))
  const find = (id: string): string => {
    let at = id
    while (parent.get(at) !== at) at = parent.get(at) as string
    parent.set(id, at)
    return at
  }
  const join = (a: string, b: string) => {
    if (parent.has(a) && parent.has(b)) parent.set(find(a), find(b))
  }

  const firstByKey = new Map<string, string>()
  for (const c of copies) {
    for (const key of [`p:${pairKey(c)}`, `q:${normalizeText(c.question)}`]) {
      const first = firstByKey.get(key)
      if (first) join(copyId(c), first)
      else firstByKey.set(key, copyId(c))
    }
  }
  for (const [a, b] of similar) join(a, b)

  const groups = new Map<string, PairCopy[]>()
  for (const c of copies) {
    const root = find(copyId(c))
    groups.set(root, [...(groups.get(root) ?? []), c])
  }
  return [...groups.values()]
    .filter((g) => g.length > 1)
    .map((g) => ({ kind: new Set(g.map(pairKey)).size === 1 ? ('identical' as const) : ('similar' as const), copies: g }))
    .sort((a, b) => Number(a.kind === 'similar') - Number(b.kind === 'similar'))
}

/** Agents that would lose this answer if `copy` and the other `removed` copies were deleted. */
export function agentsLosing(copy: PairCopy, group: PairCopy[], removed: ReadonlySet<string>): string[] {
  const kept = new Set(group.filter((c) => !removed.has(copyId(c))).flatMap((c) => c.agentIds))
  return copy.agentIds.filter((id) => !kept.has(id))
}

/**
 * What to tick for removal to start with: in identical groups, every copy we may remove without any agent
 * losing the answer. Similar groups start unticked, because their answers can differ.
 */
export function defaultRemovals(groups: PairGroup[]): Set<string> {
  const out = new Set<string>()
  for (const g of groups) {
    if (g.kind !== 'identical') continue
    // Keep the one that can't be removed, else the one most agents rely on.
    const [keeper, ...rest] = [...g.copies].sort(
      (a, b) => Number(a.editable) - Number(b.editable) || b.agentIds.length - a.agentIds.length,
    )
    const covered = new Set(keeper.agentIds)
    for (const c of rest) if (c.editable && c.agentIds.every((id) => covered.has(id))) out.add(copyId(c))
  }
  return out
}
