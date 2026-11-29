import { createHash, timingSafeEqual } from 'node:crypto'

// PKCE (RFC 7636), S256 only: the plain method offers no protection, so it is not supported.

const VERIFIER = /^[A-Za-z0-9\-._~]{43,128}$/
const CHALLENGE = /^[A-Za-z0-9\-_]{43}$/

export const isValidChallenge = (c: unknown): c is string => typeof c === 'string' && CHALLENGE.test(c)

export function verifyS256(verifier: unknown, challenge: string): boolean {
  if (typeof verifier !== 'string' || !VERIFIER.test(verifier)) return false
  const expected = Buffer.from(createHash('sha256').update(verifier).digest('base64url'))
  const given = Buffer.from(challenge)
  return expected.length === given.length && timingSafeEqual(expected, given)
}
