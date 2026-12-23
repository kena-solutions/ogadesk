import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  config: { monthlyTokenCap: null as number | null } as unknown,
  generated: '' as string,
  gen: vi.fn(),
  teammate: [] as { content_text: string }[],
  pendingToday: 0,
  tokensUsed: 0,
  inserted: [] as Record<string, unknown>[],
  insertError: null as { code: string; message: string } | null,
}))

vi.mock('./config', () => ({ loadAgentConfig: async () => h.config }))
vi.mock('./run', () => ({
  runGeneration: async (...a: unknown[]) => {
    h.gen(...a)
    return { text: h.generated }
  },
}))

import { DAILY_DRAFTS_PER_ACCOUNT, draftSuggestion, extractAnswer, hasPersonalDetails, usableDraft, type SuggestionCandidate } from './suggestions'

const db = {
  rpc: async () => ({ data: h.tokensUsed, error: null }),
  from: (table: string) => {
    if (table === 'ai_knowledge_suggestions') {
      return {
        select: () => ({ eq: () => ({ eq: () => ({ gte: async () => ({ count: h.pendingToday }) }) }) }),
        insert: async (row: Record<string, unknown>) => {
          if (!h.insertError) h.inserted.push(row)
          return { error: h.insertError }
        },
      }
    }
    // messages
    const chain: Record<string, unknown> = {}
    for (const m of ['select', 'eq', 'neq', 'not', 'gt', 'order']) chain[m] = () => chain
    chain.limit = async () => ({ data: h.teammate })
    return chain
  },
} as never

const cand: SuggestionCandidate = { account_id: 'a', conversation_id: 'c', agent_id: 'g', question: 'How long is delivery?', handoff_at: '2026-01-01T00:00:00Z' }

beforeEach(() => {
  h.config = { monthlyTokenCap: null }
  h.generated = 'Delivery takes 3 days.'
  h.gen.mockClear()
  h.teammate = [{ content_text: 'Delivery takes 3 days after we confirm your payment.' }]
  h.pendingToday = 0
  h.tokensUsed = 0
  h.inserted = []
  h.insertError = null
})

describe('hasPersonalDetails', () => {
  it('flags emails and phone-like numbers', () => {
    expect(hasPersonalDetails('write to jane@acme.com')).toBe(true)
    expect(hasPersonalDetails('call +234 801 234 5678')).toBe(true)
    expect(hasPersonalDetails('delivery takes 3 days')).toBe(false)
  })
})

describe('usableDraft', () => {
  it('drops SKIP and empty drafts', () => {
    expect(usableDraft('SKIP', 'x')).toBeNull()
    expect(usableDraft('  skip.', 'x')).toBeNull()
    expect(usableDraft('', 'x')).toBeNull()
  })
  it('drops a draft with a fact the teammate never gave', () => {
    expect(usableDraft('Delivery takes 5 days.', 'Delivery takes 3 days')).toBeNull()
    expect(usableDraft('See acme.com/shipping', 'Delivery takes 3 days')).toBeNull()
  })
  it('keeps a supported draft', () => {
    expect(usableDraft(' Delivery takes 3 days. ', 'Delivery takes 3 days after payment')).toBe('Delivery takes 3 days.')
  })
})

describe('draftSuggestion', () => {
  it('saves a pending draft from the teammate reply', async () => {
    expect(await draftSuggestion(db, cand)).toBe('drafted')
    expect(h.inserted[0]).toMatchObject({ account_id: 'a', conversation_id: 'c', status: 'pending', suggested_answer: 'Delivery takes 3 days.' })
  })
  it('records a skip (so the chat is not looked at again) when the model says SKIP', async () => {
    h.generated = 'SKIP'
    expect(await draftSuggestion(db, cand)).toBe('skipped')
    expect(h.inserted[0]).toMatchObject({ status: 'skipped', suggested_answer: '' })
  })
  it('skips without asking the model when the reply is short or has personal details', async () => {
    h.teammate = [{ content_text: 'ok' }]
    expect(await draftSuggestion(db, cand)).toBe('skipped')
    h.teammate = [{ content_text: 'Please email me at jane@acme.com so we can sort it out.' }]
    expect(await draftSuggestion(db, cand)).toBe('skipped')
    expect(h.gen).not.toHaveBeenCalled()
  })
  it('skips a chat whose agent is gone', async () => {
    expect(await draftSuggestion(db, { ...cand, agent_id: null })).toBe('skipped')
  })
  it('waits (no row) when the workspace hit its daily limit', async () => {
    h.pendingToday = DAILY_DRAFTS_PER_ACCOUNT
    expect(await draftSuggestion(db, cand)).toBe('later')
    expect(h.inserted).toEqual([])
  })
  it('waits when the agent used its monthly limit', async () => {
    h.config = { monthlyTokenCap: 1000 }
    h.tokensUsed = 1000
    expect(await draftSuggestion(db, cand)).toBe('later')
    expect(h.gen).not.toHaveBeenCalled()
  })
  it('treats a duplicate (another run got there first) as done, other save errors as retry', async () => {
    h.insertError = { code: '23505', message: 'dup' }
    expect(await draftSuggestion(db, cand)).toBe('drafted')
    h.insertError = { code: 'XX', message: 'boom' }
    expect(await draftSuggestion(db, cand)).toBe('later')
  })
})

describe('extractAnswer', () => {
  const config = {} as never
  it('returns the reusable answer', async () => {
    expect(await extractAnswer(db, config, cand)).toEqual({ answer: 'Delivery takes 3 days.' })
  })
  it('says why there is no answer, without asking the model for short or personal replies', async () => {
    h.teammate = [{ content_text: 'ok' }]
    expect(await extractAnswer(db, config, cand)).toEqual({ skip: 'too_short' })
    h.teammate = [{ content_text: 'Please call me on +234 801 234 5678 and we can sort it out.' }]
    expect(await extractAnswer(db, config, cand)).toEqual({ skip: 'personal' })
    expect(h.gen).not.toHaveBeenCalled()
  })
  it('treats SKIP and an answer with an invented number as specific', async () => {
    h.generated = 'SKIP'
    expect(await extractAnswer(db, config, cand)).toEqual({ skip: 'specific' })
    h.generated = 'Delivery takes 9 days.'
    expect(await extractAnswer(db, config, cand)).toEqual({ skip: 'specific' })
  })
})
