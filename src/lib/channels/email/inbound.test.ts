import { createHmac } from 'node:crypto'
import { describe, expect, it } from 'vitest'

import { parseAddress, parseInboundEmail, stripQuoted, verifySignature } from './inbound'

const secret = 'whsec_test'
const body = '{"id":"m1"}'
const now = 1_700_000_000_000
const ts = String(now / 1000)
const sign = (t: string, b: string) => `sha256=${createHmac('sha256', secret).update(`${t}.${b}`).digest('hex')}`

describe('verifySignature', () => {
  const base = { secret, body, now, timestamp: ts, signature: sign(ts, body) }

  it('accepts a fresh signature over timestamp.body', async () => {
    expect(await verifySignature(base)).toBe(true)
  })

  it('rejects a changed body, another secret, a stale timestamp and a missing header', async () => {
    expect(await verifySignature({ ...base, body: '{"id":"m2"}' })).toBe(false)
    expect(await verifySignature({ ...base, secret: 'other' })).toBe(false)
    expect(await verifySignature({ ...base, now: now + 301_000 })).toBe(false)
    expect(await verifySignature({ ...base, signature: null })).toBe(false)
    expect(await verifySignature({ ...base, timestamp: null })).toBe(false)
  })
})

describe('parseInboundEmail', () => {
  it('reads sender, subject, threading header and drops the quoted history', () => {
    const email = parseInboundEmail({
      id: 'in_1',
      from: 'Ada Obi <Ada@Example.com>',
      subject: 'Printer\r\nbroken',
      text: 'It still fails.\n\nOn Mon, 1 Dec 2026, Support wrote:\n> Try again',
      headers: { 'Message-ID': '<abc@example.com>' },
      authentication: { spf: 'pass' },
    })
    expect(email).toMatchObject({ fromEmail: 'ada@example.com', fromName: 'Ada Obi', subject: 'Printer broken', text: 'It still fails.', messageId: '<abc@example.com>', unverified: false })
  })

  it('turns an HTML-only message into plain text without scripts', () => {
    const email = parseInboundEmail({ id: 'in_2', from: 'a@b.co', html: '<style>p{}</style><p>Hi &amp; bye</p><script>alert(1)</script>' })
    expect(email?.text).toBe('Hi & bye')
  })

  it('flags a sender that SPF and DKIM do not vouch for', () => {
    expect(parseInboundEmail({ id: 'x', from: 'a@b.co', authentication: { spf: 'fail', dkim: 'fail' } })?.unverified).toBe(true)
    expect(parseInboundEmail({ id: 'x', from: 'a@b.co', authentication: { spf: 'fail', dkim: 'pass' } })?.unverified).toBe(false)
  })

  it('keeps small attachments and names the ones it cannot take', () => {
    const email = parseInboundEmail({
      id: 'x',
      from: 'a@b.co',
      attachments: [
        { filename: 'a.pdf', content_base64: Buffer.from('%PDF-1.4').toString('base64') },
        { filename: '../big.zip', content_base64: null },
      ],
    })
    expect(email?.attachments.map((a) => a.name)).toEqual(['a.pdf'])
    expect(email?.skipped).toEqual(['.._big.zip'])
  })

  it('returns null without a usable sender or id', () => {
    expect(parseInboundEmail({ id: 'x', from: 'nobody' })).toBeNull()
    expect(parseInboundEmail({ from: 'a@b.co' })).toBeNull()
    expect(parseAddress({ email: 'a@b.co', name: 'A' })).toEqual({ email: 'a@b.co', name: 'A' })
  })

  it('keeps a message that is only a quote', () => {
    expect(stripQuoted('> all quoted')).toBe('> all quoted')
  })
})
