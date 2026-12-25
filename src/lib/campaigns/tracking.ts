import { createHmac, timingSafeEqual } from 'node:crypto'

// The per-recipient token inside tracked links and the open pixel. It names one campaign recipient and
// is signed with a server secret, so a made-up or changed token records and redirects nothing.

const sign = (id: string) => createHmac('sha256', process.env.ENCRYPTION_KEY ?? '').update(`rcpt:${id}`).digest('base64url').slice(0, 22)
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const recipientToken = (recipientId: string): string => `${recipientId}.${sign(recipientId)}`

export function readRecipientToken(token: string): string | null {
  const clean = token.replace(/\.gif$/i, '')
  const dot = clean.lastIndexOf('.')
  if (dot < 0) return null
  const id = clean.slice(0, dot)
  const given = Buffer.from(clean.slice(dot + 1))
  const expected = Buffer.from(sign(id))
  return UUID.test(id) && given.length === expected.length && timingSafeEqual(given, expected) ? id : null
}

const SCANNERS = /(barracuda|proofpoint|mimecast|symantec|trendmicro|forcepoint|safelinks|microsoft office|outlook-ios|ironport|mcafee|bot|crawler|spider|preview|googleimageproxy|yahoomailproxy|applemail.*proxy|java\/|python-requests|curl\/|wget)/i

/** A hit a person did not make: a link scanner or an image proxy that fetches on delivery. */
export function looksAutomatic(userAgent: string | null, kind: 'open' | 'click', msSinceSent: number | null): boolean {
  if (!userAgent) return true
  if (SCANNERS.test(userAgent)) return true
  return kind === 'click' && msSinceSent !== null && msSinceSent < 3000
}

// A short form for texts, where every character is paid for: 22 characters name the recipient, 8 sign it.
const signShort = (id: string) => createHmac('sha256', process.env.ENCRYPTION_KEY ?? '').update(`sms-link:${id}`).digest('base64url').slice(0, 8)

export const smsLinkToken = (recipientId: string): string =>
  `${Buffer.from(recipientId.replace(/-/g, ''), 'hex').toString('base64url')}.${signShort(recipientId)}`

export function readSmsLinkToken(token: string): string | null {
  const [head, sig, extra] = token.split('.')
  if (extra !== undefined || !head || !sig || !/^[A-Za-z0-9_-]{22}$/.test(head) || sig.length !== 8) return null
  const hex = Buffer.from(head, 'base64url').toString('hex')
  if (hex.length !== 32) return null
  const id = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
  const expected = Buffer.from(signShort(id))
  const given = Buffer.from(sig)
  return given.length === expected.length && timingSafeEqual(given, expected) ? id : null
}
