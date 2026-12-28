import { createHmac, timingSafeEqual } from 'node:crypto'

// The signed "stop these reports" link. It names the person and never expires: an old email's link must keep working.

const sign = (userId: string) => createHmac('sha256', process.env.ENCRYPTION_KEY ?? '').update(`report:${userId}`).digest('base64url').slice(0, 32)

export const reportToken = (userId: string): string => `${userId}.${sign(userId)}`

export function readReportToken(token: string): string | null {
  const [userId, sig, extra] = token.split('.')
  if (!userId || !sig || extra !== undefined || !/^[0-9a-f-]{36}$/i.test(userId)) return null
  const expected = Buffer.from(sign(userId))
  const given = Buffer.from(sig)
  return given.length === expected.length && timingSafeEqual(given, expected) ? userId : null
}
