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
