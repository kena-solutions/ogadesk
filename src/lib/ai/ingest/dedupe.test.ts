import { describe, it, expect } from 'vitest'
import { agentsLosing, copyId, defaultRemovals, groupPairs, normalizeText, type PairCopy } from './dedupe'

const copy = (documentId: string, question: string, answer: string, over: Partial<PairCopy> = {}): PairCopy => ({
  documentId,
  index: 0,
  sourceId: documentId,
  sourceName: documentId,
  question,
  answer,
  editable: true,
  agentIds: [],
  ...over,
})

describe('normalizeText', () => {
  it('ignores case, spacing and punctuation', () => {
    expect(normalizeText('  What are your HOURS?? ')).toBe(normalizeText('what are your hours'))
  })

  it('keeps what changes the meaning', () => {
    expect(normalizeText('$10')).not.toBe(normalizeText('€10'))
    expect(normalizeText('10%')).not.toBe(normalizeText('10'))
    expect(normalizeText('-10')).not.toBe(normalizeText('10'))
    expect(normalizeText('1.5 kg')).not.toBe(normalizeText('15 kg'))
  })

  it('keeps letters of other scripts', () => {
    expect(normalizeText('ساعات العمل؟')).toBe('ساعات العمل')
    expect(normalizeText('खुलने का समय')).toBe('खुलने का समय')
  })
})

describe('groupPairs', () => {
  it('separates identical copies from ones that answer differently', () => {
    const groups = groupPairs([
      copy('a', 'Hours?', '9 to 5'),
      copy('b', 'hours', '9 to 5.'),
      copy('c', 'Delivery?', 'Two days'),
      copy('d', 'delivery', 'Five days'),
      copy('e', 'Refunds?', 'Yes'),
    ])
    expect(groups.map((g) => [g.kind, g.copies.map((c) => c.documentId)])).toEqual([
      ['identical', ['a', 'b']],
      ['similar', ['c', 'd']],
    ])
  })

  it('joins pairs found by meaning and ignores unknown ids', () => {
    const groups = groupPairs(
      [copy('a', 'Hours?', '9 to 5'), copy('b', 'When do you open?', '9 to 5')],
      [['a:0', 'b:0'], ['a:0', 'gone:0']],
    )
    expect(groups).toHaveLength(1)
    expect(groups[0].kind).toBe('similar')
  })
})

describe('removal defaults', () => {
  it('ticks extra identical copies, never one an agent depends on', () => {
    const groups = groupPairs([
      copy('a', 'Hours?', '9', { agentIds: ['sales'] }),
      copy('b', 'Hours?', '9'),
      copy('c', 'Hours?', '9', { agentIds: ['support'] }),
    ])
    const ticked = defaultRemovals(groups)
    expect([...ticked]).toEqual(['b:0'])
    expect(agentsLosing(groups[0].copies[2], groups[0].copies, new Set([...ticked, 'c:0']))).toEqual(['support'])
  })

  it('keeps the copy that cannot be removed', () => {
    const groups = groupPairs([copy('a', 'Hours?', '9'), copy('b', 'Hours?', '9', { editable: false })])
    expect([...defaultRemovals(groups)]).toEqual([copyId({ documentId: 'a', index: 0 })])
  })

  it('ticks nothing when answers differ', () => {
    expect(defaultRemovals(groupPairs([copy('a', 'Hours?', '9'), copy('b', 'Hours?', '10')])).size).toBe(0)
  })
})
