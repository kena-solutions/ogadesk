import { describe, expect, it } from 'vitest'

import { readUnsubscribeToken, skipReason, smsStopToken, unsubscribeToken } from './unsubscribe'

const ID = '0b7f7a52-2f1c-4c53-9a0e-3b6c1f1d2a10'

describe('unsubscribe token', () => {
  it('round-trips the contact and channel', () => {
    expect(readUnsubscribeToken(unsubscribeToken(ID, 'sms'))).toEqual({ contactId: ID, channel: 'sms' })
  })
  it('rejects a changed channel, contact or signature', () => {
    const t = unsubscribeToken(ID, 'email')
    expect(readUnsubscribeToken(t.replace('.email.', '.sms.'))).toBeNull()
    expect(readUnsubscribeToken(t.replace(ID.slice(0, 4), 'ffff'))).toBeNull()
    expect(readUnsubscribeToken(t.slice(0, -2) + 'xx')).toBeNull()
    expect(readUnsubscribeToken('nonsense')).toBeNull()
  })
})

describe('short stop token (SMS)', () => {
  it('is short and round-trips as the sms channel', () => {
    const t = smsStopToken(ID)
    expect(t.length).toBeLessThanOrEqual(33)
    expect(readUnsubscribeToken(t)).toEqual({ contactId: ID, channel: 'sms' })
  })
  it('rejects a changed id or signature', () => {
    const t = smsStopToken(ID)
    expect(readUnsubscribeToken(`A${t.slice(1)}`)).toBeNull()
    expect(readUnsubscribeToken(`${t.slice(0, -1)}${t.endsWith('a') ? 'b' : 'a'}`)).toBeNull()
    expect(readUnsubscribeToken('short.token')).toBeNull()
  })
})

describe('skipReason', () => {
  it('skips blocked, unsubscribed and addressless contacts per channel', () => {
    expect(skipReason({ email: 'a@b.co', blocked_at: 'x' }, 'email')).toBe('blocked')
    expect(skipReason({ email: 'a@b.co', email_unsubscribed_at: 'x' }, 'email')).toBe('unsubscribed')
    expect(skipReason({ email: ' ' }, 'email')).toBe('no_address')
    expect(skipReason({ email: 'a@b.co', sms_unsubscribed_at: 'x' }, 'email')).toBeNull()
    expect(skipReason({ phone: '+254700000000', sms_unsubscribed_at: 'x' }, 'sms')).toBe('unsubscribed')
    expect(skipReason({ phone: '+254700000000' }, 'sms')).toBeNull()
  })
})
