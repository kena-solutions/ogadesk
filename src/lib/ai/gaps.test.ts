import { describe, expect, it } from 'vitest'
import { gapKey } from './gaps'
import { retrievalMode } from './knowledge'
import type { KnowledgeHit } from './types'

const hit = (matchedBy: KnowledgeHit['matchedBy']): KnowledgeHit => ({ chunkId: 'c', sourceId: null, documentId: null, title: null, content: 'x', score: 0.5, matchedBy })

describe('gapKey', () => {
  it('matches the SQL grouping: trimmed, lower-cased, 300 chars', () => {
    expect(gapKey('  Do You Ship to MARS? ')).toBe('do you ship to mars?')
    expect(gapKey('a'.repeat(400))).toHaveLength(300)
  })
  it('is null for blank questions', () => {
    expect(gapKey('   ')).toBeNull()
  })
})

describe('retrievalMode', () => {
  it('is none without hits', () => expect(retrievalMode([])).toBe('none'))
  it('is the single kind when all hits agree', () => {
    expect(retrievalMode([hit('semantic'), hit('semantic')])).toBe('semantic')
    expect(retrievalMode([hit('keyword')])).toBe('keyword')
  })
  it('is both when a hit matched both or the kinds are mixed', () => {
    expect(retrievalMode([hit('both')])).toBe('both')
    expect(retrievalMode([hit('semantic'), hit('keyword')])).toBe('both')
  })
})
