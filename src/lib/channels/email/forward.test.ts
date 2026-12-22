import { describe, expect, it, vi } from 'vitest'

import { cleanForwardAddress, confirmForward, forwardInbound, forwardTokenIsLive, isOwnAddress } from './forward'
import { parseInboundEmail, type InboundEmail } from './inbound'

const email = (over: Partial<InboundEmail> = {}): InboundEmail => ({ id: 'e1', fromEmail: 'ada@x.com', fromName: 'Ada', subject: 'Hi', text: 'hello', messageId: null, unverified: false, automated: false, attachments: [], skipped: [], ...over })

/** A db whose every query answers with `row`; any write is recorded. */
function db(row: unknown) {
  const chain: Record<string, unknown> = {}
  for (const m of ['select', 'eq', 'not', 'gt', 'update', 'insert', 'delete']) chain[m] = vi.fn(() => chain)
  chain.maybeSingle = vi.fn(async () => ({ data: row }))
  const from = vi.fn(() => chain)
  const rpc = vi.fn(async () => ({ data: 'ok', error: null }))
  return { client: { from, rpc } as never, from, rpc }
}

describe('cleanForwardAddress', () => {
  it('lowercases and trims a good address', () => expect(cleanForwardAddress('  Me@Gmail.com ')).toBe('me@gmail.com'))
  it.each(['', 'nope', 'a@b', 'a b@c.com', 'a@b.com, c@d.com', 42, null])('rejects %j', (v) => expect(() => cleanForwardAddress(v)).toThrow())
})

describe('isOwnAddress', () => {
  it('blocks the mailbox itself, the domains it sends from and their subdomains', () => {
    expect(isOwnAddress('issues@acme.com', ['acme.com'], 'issues@acme.com')).toBe(true)
    expect(isOwnAddress('sales@acme.com', ['acme.com'], 'issues@acme.com')).toBe(true)
    expect(isOwnAddress('x@support.acme.com', ['acme.com'], 'issues@acme.com')).toBe(true)
  })
  it('allows other domains, including look-alikes', () => {
    expect(isOwnAddress('me@gmail.com', ['acme.com'], 'issues@acme.com')).toBe(false)
    expect(isOwnAddress('me@notacme.com', ['acme.com'], 'issues@acme.com')).toBe(false)
  })
})

describe('automated mail', () => {
  const payload = (headers: unknown) => ({ message: { id: 'm1', from: 'ada@x.com', subject: 'Hi', text: 'yo', headers } })
  it('is flagged for our own forwards and for auto-replies, not for normal mail', () => {
    expect(parseInboundEmail(payload({ 'X-OgaDesk-Forward': '1' }))?.automated).toBe(true)
    expect(parseInboundEmail(payload({ 'Auto-Submitted': 'auto-replied' }))?.automated).toBe(true)
    expect(parseInboundEmail(payload({ 'Auto-Submitted': 'no' }))?.automated).toBe(false)
    expect(parseInboundEmail(payload({}))?.automated).toBe(false)
  })
})

describe('forwardInbound', () => {
  const ref = { id: 'mb1', accountId: 'a1' }
  it('does nothing for automated mail, without touching the database', async () => {
    const { client, from } = db(null)
    expect(await forwardInbound(client, ref, email({ automated: true }))).toBe('skipped')
    expect(from).not.toHaveBeenCalled()
  })
  it('does nothing when no address is set or it has not confirmed', async () => {
    for (const row of [null, { forward_to: null, forward_confirmed_at: null, domain: { domain: 'acme.com', sending_allowed: true } }, { forward_to: 'me@gmail.com', forward_confirmed_at: null, domain: { domain: 'acme.com', sending_allowed: true } }]) {
      const { client, rpc } = db(row)
      expect(await forwardInbound(client, ref, email())).toBe('skipped')
      expect(rpc).not.toHaveBeenCalled()
    }
  })
})

describe('confirmation links', () => {
  it('rejects anything that is not a 64-character token without asking the database', async () => {
    const { client, from } = db(null)
    expect(await confirmForward(client, 'abc')).toBe(false)
    expect(await forwardTokenIsLive(client, '../x')).toBe(false)
    expect(from).not.toHaveBeenCalled()
  })
})
