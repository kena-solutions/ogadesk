import { describe, expect, it } from 'vitest'
import { healthIssues, type KnowledgeHealthData } from './knowledge-health'

const base: KnowledgeHealthData = { documents: 10, keyword_only_documents: 0, failed_sources: 0, stale_sources: 0, embedder: 'own' }

describe('healthIssues', () => {
  it('is quiet when all is well', () => expect(healthIssues(base)).toEqual([]))
  it('is quiet for an empty library', () => expect(healthIssues({ ...base, documents: 0, embedder: 'none' })).toEqual([]))
  it('explains keyword-only search when there is no embedder, or a broken key', () => {
    expect(healthIssues({ ...base, embedder: 'none' })).toEqual([{ key: 'keywordOnly' }])
    expect(healthIssues({ ...base, embedder: 'broken' })).toEqual([{ key: 'keyBroken' }])
  })
  it('counts documents still catching up when an embedder exists', () => {
    expect(healthIssues({ ...base, embedder: 'platform', keyword_only_documents: 4 })).toEqual([{ key: 'catchingUp', count: 4 }])
  })
  it('adds failed and stale sources', () => {
    expect(healthIssues({ ...base, failed_sources: 1, stale_sources: 2 })).toEqual([
      { key: 'failed', count: 1 },
      { key: 'stale', count: 2 },
    ])
  })
})
