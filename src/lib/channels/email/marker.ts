import { createHmac, timingSafeEqual } from 'node:crypto'

// Marks the emails the inbox sends, so their delivery reports are not counted again as SMTP sends.
// Signed with a server secret: a customer sending over SMTP cannot forge it to avoid being counted.

export function sendMarker(messageId: string): string {
  return createHmac('sha256', process.env.ENCRYPTION_KEY ?? '').update(`email-send:${messageId}`).digest('hex').slice(0, 32)
}

export function isOurSend(messageId: string | null, marker: string | null): boolean {
  if (!messageId || !marker) return false
  const expected = Buffer.from(sendMarker(messageId))
  const given = Buffer.from(marker)
  return given.length === expected.length && timingSafeEqual(given, expected)
}
