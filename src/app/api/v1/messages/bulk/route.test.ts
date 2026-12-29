import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({ key: vi.fn(), bulk: vi.fn() }))
vi.mock('@/lib/auth/api-context', () => ({ requireApiKey: m.key }))
vi.mock('@/lib/templates/transactional-bulk', () => ({ MAX_BULK_RECIPIENTS: 100, sendTransactionalBulk: m.bulk }))

import { POST } from './route'

const post = (body: unknown, headers: Record<string, string> = {}) =>
  POST(new Request('http://x/api/v1/messages/bulk', { method: 'POST', body: JSON.stringify(body), headers }))
const good = { channel: 'sms', template: { id: 't1' }, recipients: [{ to: '+1' }] }
let keys = 0

beforeEach(() => {
  keys += 1
  m.key.mockReset().mockResolvedValue({ keyId: `k${keys}`, accountId: 'a', supabase: {} })
  m.bulk.mockReset().mockResolvedValue({ summary: { total: 1, sent: 1 }, results: [] })
})

describe('POST /api/v1/messages/bulk', () => {
  it('needs messages:send and passes the request on', async () => {
    const res = await post(good, { 'Idempotency-Key': 'abc' })
    expect(res.status).toBe(200)
    expect(m.key).toHaveBeenCalledWith(expect.anything(), 'messages:send')
    expect(m.bulk).toHaveBeenCalledWith({}, 'a', expect.objectContaining({ channel: 'sms', idempotencyKey: 'abc', recipients: [{ to: '+1' }] }))
  })

  it('refuses WhatsApp, a missing template and more than 100 recipients', async () => {
    expect((await post({ ...good, channel: 'whatsapp' })).status).toBe(400)
    expect((await post({ ...good, template: {} })).status).toBe(400)
    expect((await post({ ...good, recipients: Array.from({ length: 101 }, () => ({ to: '+1' })) })).status).toBe(400)
    expect((await post({ ...good, recipients: [] })).status).toBe(400)
    expect(m.bulk).not.toHaveBeenCalled()
  })

  it('allows 10 bulk calls a minute per key', async () => {
    m.key.mockResolvedValue({ keyId: 'busy', accountId: 'a', supabase: {} })
    for (let i = 0; i < 10; i += 1) expect((await post(good)).status).toBe(200)
    expect((await post(good)).status).toBe(429)
  })
})
