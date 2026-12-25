import { describe, expect, it } from 'vitest'

import { readSmsLinkToken, smsLinkToken } from './tracking'

describe('sms link token', () => {
  const id = '0b7f7a52-2f1c-4c53-9a0e-3b6c1f1d2a10'
  it('is short and reads back to the recipient', () => {
    const t = smsLinkToken(id)
    expect(t.length).toBe(31)
    expect(readSmsLinkToken(t)).toBe(id)
  })
  it('rejects a changed or made-up token', () => {
    const t = smsLinkToken(id)
    expect(readSmsLinkToken(t.slice(0, -1) + (t.endsWith('A') ? 'B' : 'A'))).toBeNull()
    expect(readSmsLinkToken('x.y')).toBeNull()
    expect(readSmsLinkToken(`${t}.z`)).toBeNull()
  })
})
