import { describe, expect, it, vi } from 'vitest'

import { setSwitch } from './switch'

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
type Call = [string, RequestInit]

describe('setSwitch', () => {
  it('posts the status to the Meta campaign', async () => {
    const f = vi.fn(async () => json({ success: true }))
    await setSwitch('tok', { network: 'meta', level: 'campaign', id: '123', adAccountId: 'act_1' }, false, f as never)
    const [url, init] = (f.mock.calls as unknown as Call[])[0]
    expect(url).toMatch(/\/123$/)
    expect(init.method).toBe('POST')
    expect(new URLSearchParams(String(init.body)).get('status')).toBe('PAUSED')
  })
  it('says what Meta said when it refuses', async () => {
    const f = vi.fn(async () => json({ error: { message: 'Permissions error', code: 200 } }, 403))
    await expect(setSwitch('t', { network: 'meta', level: 'ad', id: '1', adAccountId: 'a' }, true, f as never)).rejects.toThrow('Meta: Permissions error')
  })
  it('updates a TikTok ad through its own endpoint', async () => {
    const f = vi.fn(async () => json({ code: 0 }))
    await setSwitch('tok', { network: 'tiktok', level: 'ad', id: '70', adAccountId: '5' }, true, f as never)
    const [url, init] = (f.mock.calls as unknown as Call[])[0]
    expect(url).toContain('/ad/status/update/')
    expect(JSON.parse(String(init.body))).toEqual({ advertiser_id: '5', ad_ids: ['70'], operation_status: 'ENABLE' })
  })
  it('treats a TikTok error code as a failure even with HTTP 200', async () => {
    const f = vi.fn(async () => json({ code: 40001, message: 'No permission' }))
    await expect(setSwitch('t', { network: 'tiktok', level: 'campaign', id: '7', adAccountId: '5' }, false, f as never)).rejects.toThrow('TikTok: No permission')
  })
})
