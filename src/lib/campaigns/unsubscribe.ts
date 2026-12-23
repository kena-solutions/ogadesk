import { createHmac, timingSafeEqual } from 'node:crypto'

// Signed unsubscribe links for campaigns. The token names the contact and the channel and is signed with
// a server secret, so nobody can unsubscribe someone else by guessing. It never expires: an old email's
// link must keep working.

export type CampaignChannel = 'email' | 'sms'

const sign = (payload: string): string =>
  createHmac('sha256', process.env.ENCRYPTION_KEY ?? '').update(`unsub:${payload}`).digest('base64url').slice(0, 32)

export function unsubscribeToken(contactId: string, channel: CampaignChannel): string {
  const payload = `${contactId}.${channel}`
  return `${payload}.${sign(payload)}`
}

/** The contact and channel a token is for, or null when it was altered or is not ours. */
export function readUnsubscribeToken(token: string): { contactId: string; channel: CampaignChannel } | null {
  const parts = token.split('.')
  if (parts.length !== 3) return null
  const [contactId, channel, sig] = parts
  if (channel !== 'email' && channel !== 'sms') return null
  if (!/^[0-9a-f-]{36}$/i.test(contactId)) return null
  const expected = Buffer.from(sign(`${contactId}.${channel}`))
  const given = Buffer.from(sig)
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null
  return { contactId, channel }
}

/** Why a contact gets nothing on this channel, or null when sending is fine. */
export function skipReason(
  contact: { email?: string | null; phone?: string | null; blocked_at?: string | null; email_unsubscribed_at?: string | null; sms_unsubscribed_at?: string | null },
  channel: CampaignChannel,
): 'blocked' | 'unsubscribed' | 'no_address' | null {
  if (contact.blocked_at) return 'blocked'
  if (channel === 'email') {
    if (!contact.email?.trim()) return 'no_address'
    return contact.email_unsubscribed_at ? 'unsubscribed' : null
  }
  if (!contact.phone?.trim()) return 'no_address'
  return contact.sms_unsubscribed_at ? 'unsubscribed' : null
}
