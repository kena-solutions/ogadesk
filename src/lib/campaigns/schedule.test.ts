import { describe, expect, it } from 'vitest'

import { MAX_AHEAD_MS, MIN_AHEAD_MS, parseScheduledAt } from './schedule'

const now = Date.parse('2026-03-02T10:00:00Z')

describe('parseScheduledAt', () => {
  it('accepts a time between 5 minutes and 90 days ahead', () => {
    expect(parseScheduledAt(new Date(now + 3_600_000).toISOString(), now).getTime()).toBe(now + 3_600_000)
    expect(() => parseScheduledAt(new Date(now + MAX_AHEAD_MS).toISOString(), now)).not.toThrow()
  })
  it('rejects the past, too soon, too far and nonsense', () => {
    for (const bad of [new Date(now - 1000).toISOString(), new Date(now + MIN_AHEAD_MS - 60_000).toISOString(), new Date(now + MAX_AHEAD_MS + 86_400_000).toISOString()]) {
      expect(() => parseScheduledAt(bad, now)).toThrow(/time/i)
    }
    expect(() => parseScheduledAt('soon', now)).toThrow()
    expect(() => parseScheduledAt(undefined, now)).toThrow()
  })
})
