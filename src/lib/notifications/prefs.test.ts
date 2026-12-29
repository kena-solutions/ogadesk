import { describe, expect, it } from 'vitest'

import { cleanPrefs, wants } from './prefs'

describe('wants', () => {
  it('is on for everything by default', () => {
    expect(wants(null, 'ai_handoff', 'email')).toBe(true)
    expect(wants({}, 'ai_handoff', 'inapp')).toBe(true)
    expect(wants({ ai_handoff: {} }, 'ai_handoff', 'email')).toBe(true)
  })
  it('turns off only the channel that was switched off', () => {
    const p = { ai_handoff: { email: false } }
    expect(wants(p, 'ai_handoff', 'email')).toBe(false)
    expect(wants(p, 'ai_handoff', 'inapp')).toBe(true)
    expect(wants({ chat_unseen: { email: false } }, 'chat_unseen', 'email')).toBe(false)
    expect(wants(null, 'chat_unseen', 'email')).toBe(true)
    expect(wants(p, 'customer_promise_due', 'email')).toBe(true)
  })
})

describe('cleanPrefs', () => {
  it('drops unknown events and non-boolean values', () => {
    expect(cleanPrefs({ ai_handoff: { email: false, inapp: 'no' }, evil: { email: false }, customer_promise_due: 5 })).toEqual({ ai_handoff: { email: false } })
    expect(cleanPrefs('x')).toEqual({})
  })
})
