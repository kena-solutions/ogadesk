import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'

import { isValidChallenge, verifyS256 } from './pkce'
import { callbackUrl, isAllowedRedirectUri, redirectLabel, redirectMatches } from './redirect'

const verifier = 'a'.repeat(50)
const challenge = createHash('sha256').update(verifier).digest('base64url')

describe('PKCE S256', () => {
  it('accepts the matching verifier only', () => {
    expect(isValidChallenge(challenge)).toBe(true)
    expect(verifyS256(verifier, challenge)).toBe(true)
    expect(verifyS256('b'.repeat(50), challenge)).toBe(false)
    expect(verifyS256('short', challenge)).toBe(false)
    expect(verifyS256(undefined, challenge)).toBe(false)
  })
  it('rejects malformed challenges', () => {
    expect(isValidChallenge('x')).toBe(false)
    expect(isValidChallenge(undefined)).toBe(false)
  })
})

describe('redirect URIs', () => {
  it('allows https, loopback http and app schemes', () => {
    for (const u of ['https://claude.ai/api/mcp/auth_callback', 'http://localhost:6274/oauth/callback', 'http://127.0.0.1:33418/cb', 'cursor://anysphere.cursor-retrieval/oauth/callback', 'vscode://x.y/cb']) expect(isAllowedRedirectUri(u), u).toBe(true)
  })
  it('rejects anything that could leak a code', () => {
    for (const u of ['http://evil.com/cb', 'javascript:alert(1)', 'data:text/html,x', 'file:///etc/passwd', 'https://a.com/cb#frag', 'https://user:pw@a.com/cb', 'not a url', '', 'chrome-extension://x/y']) expect(isAllowedRedirectUri(u), u).toBe(false)
    expect(isAllowedRedirectUri(undefined)).toBe(false)
  })
  it('matches exactly, except the port of a loopback app', () => {
    const reg = ['https://claude.ai/cb', 'http://localhost:1111/cb']
    expect(redirectMatches(reg, 'https://claude.ai/cb')).toBe(true)
    expect(redirectMatches(reg, 'https://claude.ai/cb2')).toBe(false)
    expect(redirectMatches(reg, 'http://localhost:2222/cb')).toBe(true)
    expect(redirectMatches(reg, 'http://localhost:2222/other')).toBe(false)
    expect(redirectMatches(reg, 'https://evil.com/cb')).toBe(false)
  })
  it('builds callback URLs and labels', () => {
    expect(callbackUrl('https://a.com/cb?x=1', { code: 'c', state: 's', empty: null })).toBe('https://a.com/cb?x=1&code=c&state=s')
    expect(redirectLabel('https://claude.ai/cb')).toBe('claude.ai')
    expect(redirectLabel('cursor://a/b')).toBe('cursor://')
  })
})
