import { describe, expect, it } from 'vitest'

import { encodeEventLine, parseEventLine } from './event-line'

describe('event lines', () => {
  it('round-trips a kind and its params', () => {
    const t = encodeEventLine('payment_received', { amount: 15000, currency: 'NGN', reference: 'ogd_abc' })
    expect(t.startsWith('#evt:payment_received|')).toBe(true)
    expect(parseEventLine(t)).toEqual({ kind: 'payment_received', params: { amount: 15000, currency: 'NGN', reference: 'ogd_abc' } })
  })
  it('ignores ordinary text and broken markers', () => {
    expect(parseEventLine('Jide')).toBeNull()
    expect(parseEventLine('#evt:oops')).toBeNull()
    expect(parseEventLine('#evt:x|{bad')).toBeNull()
    expect(parseEventLine(null)).toBeNull()
  })
})
