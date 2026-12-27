import { describe, expect, it, vi } from 'vitest'

import { AtError, atClient, sendAddress, parseCost, verdictFor } from './africastalking'

describe('verdictFor', () => {
  it('accepts 100-102', () => {
    for (const c of [100, 101, 102]) expect(verdictFor(c)).toEqual({ kind: 'accepted' })
  })
  it('treats a bad number or sender as that person only, and blocks as an opt-out', () => {
    expect(verdictFor(403)).toMatchObject({ kind: 'rejected', optOut: false })
    expect(verdictFor(402)).toMatchObject({ kind: 'rejected', optOut: false })
    expect(verdictFor(406)).toMatchObject({ kind: 'rejected', optOut: true })
    expect(verdictFor(409)).toMatchObject({ kind: 'rejected', optOut: true })
  })
  it('treats our own balance and risk hold as the account problem, not the customer', () => {
    expect(verdictFor(405).kind).toBe('account')
    expect(verdictFor(401).kind).toBe('account')
    expect(verdictFor(500).kind).toBe('retry')
    expect(verdictFor(999)).toMatchObject({ kind: 'rejected' })
  })
})

describe('parseCost', () => {
  it('reads currency and amount', () => {
    expect(parseCost('KES 0.8000')).toEqual({ currency: 'KES', amount: 0.8 })
    expect(parseCost(' usd 2 ')).toEqual({ currency: 'USD', amount: 2 })
    expect(parseCost('free')).toBeNull()
    expect(parseCost(undefined)).toBeNull()
  })
})

describe('sendAddress', () => {
  it('uses the saved full address as it is, and fills in the path for older saved values', () => {
    expect(sendAddress('https://api.africastalking.com/version1/messaging/bulk')).toBe('https://api.africastalking.com/version1/messaging/bulk')
    expect(sendAddress('https://api.africastalking.com/version1/')).toBe('https://api.africastalking.com/version1/messaging/bulk')
    expect(sendAddress('https://api.africastalking.com')).toBe('https://api.africastalking.com/version1/messaging/bulk')
    expect(sendAddress('https://other.example/v2/send')).toBe('https://other.example/v2/send')
  })
})

describe('atClient.send', () => {
  const config = { apiKey: 'k', username: 'u', baseUrl: 'https://at.test/' }
  it('posts the bulk body with the key in the header and returns the recipients', async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ SMSMessageData: { Recipients: [{ statusCode: 101, number: '+254700000000', status: 'Success', cost: 'KES 0.8000', messageId: 'M1' }] } })))
    const out = await atClient(config, fetcher as unknown as typeof fetch).send({ message: 'Hi', senderId: 'S', to: ['+254700000000'] })
    expect(out[0]!.messageId).toBe('M1')
    const [url, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://at.test/version1/messaging/bulk')
    expect((init.headers as Record<string, string>).apiKey).toBe('k')
    expect(JSON.parse(init.body as string)).toEqual({ username: 'u', message: 'Hi', senderId: 'S', phoneNumbers: ['+254700000000'] })
  })
  it('raises AtError with status 0 when there is no answer or it cannot be read', async () => {
    await expect(atClient(config, (async () => { throw new Error('boom') }) as unknown as typeof fetch).send({ message: 'x', senderId: 'S', to: ['+1'] })).rejects.toMatchObject({ name: 'AtError', status: 0 })
    await expect(atClient(config, (async () => new Response('{}')) as unknown as typeof fetch).send({ message: 'x', senderId: 'S', to: ['+1'] })).rejects.toBeInstanceOf(AtError)
    await expect(atClient(config, (async () => new Response('no', { status: 401 })) as unknown as typeof fetch).send({ message: 'x', senderId: 'S', to: ['+1'] })).rejects.toMatchObject({ status: 401 })
  })
})
