import { describe, expect, it, vi } from 'vitest'

import { PostShibaError, type PostShibaClient } from '@/lib/channels/email/postshiba'
import { MetaApiError } from '@/lib/whatsapp/meta-api'

import { consumeOutbound } from './consumer'
import { classifyEmailError, delaySeconds, isMetaRateLimit, sendQueuedEmail, type EmailPayload } from './queue'

const payload = (over: Partial<EmailPayload> = {}): EmailPayload => ({ body: '{"to":["a@b.co"]}', clusterId: 'c1', safeRetry: true, claim: 'ok', ...over })

describe('classifyEmailError', () => {
  it('always queues a 429, honouring Retry-After and the cluster cap', () => {
    expect(classifyEmailError(new PostShibaError('x', 429, 'rate_limited', 30), false)).toMatchObject({ state: 'queued', waitMs: 30_000, throttled: true })
    expect(classifyEmailError(new PostShibaError('x', 429, 'throttled'), false)).toMatchObject({ state: 'queued', waitMs: 600_000 })
  })
  it('repeats an unanswered send only when the provider de-duplicates it', () => {
    for (const status of [0, 500, 503]) {
      expect(classifyEmailError(new PostShibaError('x', status), true).state).toBe('queued')
      expect(classifyEmailError(new PostShibaError('x', status), false).state).toBe('uncertain')
    }
  })
  it('fails what was refused for good', () => {
    expect(classifyEmailError(new PostShibaError('x', 422), true).state).toBe('failed')
    expect(classifyEmailError(new PostShibaError('x', 409, 'idempotency_conflict'), true).state).toBe('failed')
  })
})

describe('sendQueuedEmail', () => {
  it('sends with the same key every time', async () => {
    const sendEmail = vi.fn().mockResolvedValue({ queued: true, message_id: 'p1' })
    const client = { sendEmail } as unknown as PostShibaClient
    await sendQueuedEmail(client, 'row1', payload())
    await sendQueuedEmail(client, 'row1', payload())
    expect(sendEmail.mock.calls[0]).toEqual(sendEmail.mock.calls[1])
    expect(sendEmail.mock.calls[0][1]).toEqual({ clusterId: 'c1', key: 'ogadesk-row1' })
  })
  it('falls back to the plain route on 404, and then no longer treats a timeout as repeatable', async () => {
    const sendEmail = vi.fn().mockRejectedValueOnce(new PostShibaError('gone', 404)).mockRejectedValueOnce(new PostShibaError('timeout', 0))
    const out = await sendQueuedEmail({ sendEmail } as unknown as PostShibaClient, 'row1', payload())
    expect(sendEmail).toHaveBeenCalledTimes(2)
    expect(out.state).toBe('uncertain')
  })
})

describe('isMetaRateLimit', () => {
  const meta = (code: number, httpStatus = 400) => new MetaApiError('x', { code, httpStatus })
  it('recognises the speed limits and nothing else', () => {
    expect(isMetaRateLimit(meta(130429))).toBe(true)
    expect(isMetaRateLimit(meta(131056))).toBe(true)
    expect(isMetaRateLimit(meta(1, 429))).toBe(true)
    expect(isMetaRateLimit(meta(131026))).toBe(false)
    expect(isMetaRateLimit(new Error('rate'))).toBe(false)
  })
})

describe('the queue consumer', () => {
  const run = async (response: Response) => {
    const message = { body: { id: 'x' }, ack: vi.fn(), retry: vi.fn() }
    await consumeOutbound({ messages: [message] }, { AUTOMATION_CRON_SECRET: 's', WORKER_SELF_REFERENCE: { fetch: async () => response } })
    return message
  }
  it('acks a finished job and hands back a waiting one', async () => {
    expect((await run(Response.json({ state: 'sent' }))).ack).toHaveBeenCalled()
    expect((await run(Response.json({ state: 'queued', retryAfterSec: 90 }))).retry).toHaveBeenCalledWith({ delaySeconds: 90 })
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    expect((await run(new Response('no', { status: 500 }))).retry).toHaveBeenCalledWith({ delaySeconds: 60 })
  })
  it('never asks for more than the queue can hold', () => {
    expect(delaySeconds(90_000_000)).toBe(43_200)
  })
})
