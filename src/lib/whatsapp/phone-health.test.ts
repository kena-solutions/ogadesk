import { describe, expect, it } from 'vitest'
import { parseMessagingLimit, parseQualityRating } from './phone-health'

describe('parseQualityRating', () => {
  it('normalises the three Meta ratings', () => {
    expect(parseQualityRating('GREEN')).toBe('GREEN')
    expect(parseQualityRating('yellow')).toBe('YELLOW')
    expect(parseQualityRating('RED')).toBe('RED')
  })

  it('treats anything else as unknown', () => {
    expect(parseQualityRating('UNKNOWN')).toBe('UNKNOWN')
    expect(parseQualityRating(undefined)).toBe('UNKNOWN')
  })
})

describe('parseMessagingLimit', () => {
  it('reads the tier values Meta documents', () => {
    expect(parseMessagingLimit('TIER_250')).toEqual({ kind: 'tier', perDay: 250 })
    expect(parseMessagingLimit('TIER_2K')).toEqual({ kind: 'tier', perDay: 2000 })
    expect(parseMessagingLimit('TIER_100K')).toEqual({ kind: 'tier', perDay: 100000 })
  })

  it('recognises an unlimited tier', () => {
    expect(parseMessagingLimit('TIER_UNLIMITED')).toEqual({ kind: 'unlimited' })
  })

  it('returns null for missing or unrecognised values', () => {
    expect(parseMessagingLimit(undefined)).toBeNull()
    expect(parseMessagingLimit('TIER_X')).toBeNull()
  })
})

import { summarizeHealth, type NumberHealth } from './phone-health'

const n = (over: Partial<NumberHealth>): NumberHealth => ({
  id: 'x', name: 'x', state: 'connected', displayPhoneNumber: null, quality: 'GREEN', limit: null, ...over,
})

describe('summarizeHealth', () => {
  it('is "none" with nothing connected', () => {
    expect(summarizeHealth([]).state).toBe('none')
    expect(summarizeHealth([n({ state: 'disconnected' })]).state).toBe('none')
  })
  it('is "ok" when every connected number is healthy (disconnected ones do not count)', () => {
    const s = summarizeHealth([n({}), n({ quality: 'GREEN' }), n({ state: 'disconnected' })])
    expect(s).toMatchObject({ state: 'ok', worst: 'GREEN', connected: 2, total: 3 })
  })
  it('flags low or medium quality as needing attention, with the worst quality', () => {
    const s = summarizeHealth([n({ quality: 'YELLOW' }), n({ quality: 'RED' }), n({})])
    expect(s).toMatchObject({ state: 'attention', worst: 'RED', attention: 2 })
  })
  it('treats a number that could not be checked as neutral, not as a problem', () => {
    const s = summarizeHealth([n({ state: 'unavailable', quality: 'UNKNOWN' }), n({})])
    expect(s).toMatchObject({ state: 'unknown', worst: 'GREEN', unavailable: 1, attention: 0 })
  })
  it('lets real attention win over a number that could not be checked', () => {
    expect(summarizeHealth([n({ state: 'unavailable', quality: 'UNKNOWN' }), n({ quality: 'RED' })]).state).toBe('attention')
  })
})
