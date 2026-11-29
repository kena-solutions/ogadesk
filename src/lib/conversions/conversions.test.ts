import { describe, expect, it, vi } from 'vitest'

import { afterFailure } from './flush'
import { normalizeEmail, normalizePhone, sha256Hex } from './hash'
import { buildMetaEvent, sendMetaEvent } from './meta'
import { buildTiktokEvent, sendTiktokEvent } from './tiktok'
import { ConversionError, ConversionSkip, type ConversionInput } from './types'

const base: ConversionInput = {
  eventId: 'deal:1:purchase:i', event: 'purchase', eventTime: 1_780_000_000, value: 5000, currency: 'NGN',
  contact: { ctwaClid: 'clid-1', ttclid: null, phone: '2348012345678', email: 'Ada@Example.com' }, wabaId: 'waba-9',
}
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status })

describe('hashing', () => {
  it('hashes known values and normalizes phone/email', async () => {
    expect(await sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
    expect(normalizePhone('+234 801 234 5678')).toBe('2348012345678')
    expect(normalizePhone('12')).toBeNull()
    expect(normalizeEmail(' Ada@Example.com ')).toBe('ada@example.com')
    expect(normalizeEmail('nope')).toBeNull()
  })
})

describe('meta', () => {
  it('builds a business-messaging purchase with value, and a lead without', () => {
    const p = buildMetaEvent(base)
    expect(p).toMatchObject({ event_name: 'Purchase', action_source: 'business_messaging', messaging_channel: 'whatsapp', event_id: 'deal:1:purchase:i', user_data: { ctwa_clid: 'clid-1', whatsapp_business_account_id: 'waba-9' }, custom_data: { value: 5000, currency: 'NGN' } })
    expect(buildMetaEvent({ ...base, event: 'lead' })).not.toHaveProperty('custom_data')
  })
  it('skips (not fails) without a click id or WABA', () => {
    expect(() => buildMetaEvent({ ...base, contact: { ...base.contact, ctwaClid: null } })).toThrow(ConversionSkip)
    expect(() => buildMetaEvent({ ...base, wabaId: null })).toThrow(ConversionSkip)
  })
  it('posts to the dataset and classifies errors', async () => {
    const ok = vi.fn().mockResolvedValue(json({ events_received: 1 }))
    await sendMetaEvent('tok', 'ds1', base, { testEventCode: 'TEST1' }, ok as never)
    const [url, init] = ok.mock.calls[0]
    expect(String(url)).toContain('/ds1/events')
    expect(JSON.parse((init as RequestInit).body as string)).toMatchObject({ test_event_code: 'TEST1', access_token: 'tok' })
    const bad = vi.fn().mockResolvedValue(json({ error: { message: 'Invalid OAuth access token', code: 190 } }, 400))
    await expect(sendMetaEvent('x', 'ds1', base, {}, bad as never)).rejects.toMatchObject({ authFailed: true, retryable: false })
    const down = vi.fn().mockResolvedValue(json({}, 503))
    await expect(sendMetaEvent('x', 'ds1', base, {}, down as never)).rejects.toMatchObject({ retryable: true })
  })
})

describe('tiktok', () => {
  it('hashes phone and email, never sends them raw', async () => {
    const e = await buildTiktokEvent(base)
    expect(e.event).toBe('Purchase')
    expect(e.user.phone).toBe(await sha256Hex('2348012345678'))
    expect(e.user.email).toBe(await sha256Hex('ada@example.com'))
    expect(JSON.stringify(e)).not.toContain('2348012345678')
    expect(JSON.stringify(e)).not.toContain('Ada@')
  })
  it('skips with no identifier and posts the CRM payload otherwise', async () => {
    await expect(buildTiktokEvent({ ...base, contact: { ctwaClid: null, ttclid: null, phone: null, email: null } })).rejects.toBeInstanceOf(ConversionSkip)
    const f = vi.fn().mockResolvedValue(json({ code: 0, message: 'OK' }))
    await sendTiktokEvent('tok', 'set1', base, {}, f as never)
    expect(JSON.parse((f.mock.calls[0][1] as RequestInit).body as string)).toMatchObject({ event_source: 'crm', event_source_id: 'set1' })
    const bad = vi.fn().mockResolvedValue(json({ code: 40105, message: 'expired' }, 200))
    await expect(sendTiktokEvent('tok', 'set1', base, {}, bad as never)).rejects.toBeInstanceOf(ConversionError)
  })
})

describe('retry policy', () => {
  it('backs off 1m, 5m, 30m, 2h, 12h then gives up; non-retryable dies at once', () => {
    expect([1, 2, 3, 4, 5].map((n) => afterFailure(n, true))).toEqual([{ dead: false, waitSeconds: 60 }, { dead: false, waitSeconds: 300 }, { dead: false, waitSeconds: 1800 }, { dead: false, waitSeconds: 7200 }, { dead: false, waitSeconds: 43200 }])
    expect(afterFailure(6, true)).toEqual({ dead: true })
    expect(afterFailure(1, false)).toEqual({ dead: true })
  })
})
