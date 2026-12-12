import { describe, expect, it } from 'vitest'
import { matchesNumberFilter } from './conversations'
import type { Conversation } from '@/types'

const conv = (whatsapp_config_id?: string | null) => ({ id: 'c', whatsapp_config_id }) as Conversation

describe('matchesNumberFilter', () => {
  it('is a no-op with nothing selected', () => {
    expect(matchesNumberFilter(conv('a'), [])).toBe(true)
    expect(matchesNumberFilter(conv(null), [])).toBe(true)
  })
  it('keeps only threads on a selected number', () => {
    expect(matchesNumberFilter(conv('a'), ['a', 'b'])).toBe(true)
    expect(matchesNumberFilter(conv('c'), ['a', 'b'])).toBe(false)
  })
  it('never matches a thread with no number recorded', () => {
    expect(matchesNumberFilter(conv(null), ['a'])).toBe(false)
    expect(matchesNumberFilter(conv(undefined), ['a'])).toBe(false)
  })
})
