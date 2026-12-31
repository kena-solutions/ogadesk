import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ ref: null as string | null, recipient: null as unknown, inserts: [] as unknown[], updates: [] as string[] }))
vi.mock('@/lib/seo', () => ({ SITE_URL: 'https://site.test' }))
vi.mock('@/lib/branding', () => ({ showsBranding: async () => false }))
vi.mock('@/lib/flows/admin-client', () => ({
  supabaseAdmin: () => ({
    from: (table: string) => {
      const q: Record<string, unknown> = {}
      for (const m of ['select', 'eq', 'is', 'not', 'order', 'limit']) q[m] = () => q
      q.update = () => (h.updates.push(table), q)
      q.insert = async (row: unknown) => (h.inserts.push(row), { error: null })
      q.maybeSingle = async () => ({
        data: table === 'sms_short_codes' ? (h.ref ? { ref_id: h.ref } : null) : table === 'campaign_recipients' ? h.recipient : null,
        error: null,
      })
      return q
    },
  }),
}))

import { GET as click } from '@/app/l/[code]/[[...n]]/route'
import { GET as stopPage, POST as stop } from '@/app/u/[code]/route'

import { saveShortCodes, SHORT_CODE, shortCode, stopLink, trackedLink } from './short-codes'

const ID = '11111111-1111-4111-8111-111111111111'
const req = (ua = 'Mozilla/5.0 (iPhone)') => new Request('https://site.test/x', { headers: { 'user-agent': ua } })
const code = shortCode('link', ID)

beforeEach(() => {
  h.ref = ID
  h.inserts = []
  h.updates = []
  h.recipient = { id: 'r1', campaign_id: 'c1', account_id: 'a1', sent_at: '2026-01-01T00:00:00Z', campaign: { links: ['https://shop.test/a', 'https://shop.test/b'] } }
})

describe('short codes', () => {
  it('is ten characters, the same each time, and differs by kind', () => {
    expect(shortCode('stop', ID)).toMatch(SHORT_CODE)
    expect(shortCode('stop', ID)).toBe(shortCode('stop', ID))
    expect(shortCode('stop', ID)).not.toBe(code)
    expect(stopLink(ID)).toBe(`site.test/u/${shortCode('stop', ID)}`)
    expect(trackedLink(ID, 0)).toBe(`site.test/l/${code}`)
    expect(trackedLink(ID, 2)).toBe(`site.test/l/${code}/2`)
  })
  it('saves them in one write and reports a failure', async () => {
    const upsert = vi.fn(async () => ({ error: { message: 'down' } }))
    const db = { from: () => ({ upsert }) } as never
    expect(await saveShortCodes(db, [{ kind: 'stop', refId: ID }])).toBe('down')
    expect(upsert).toHaveBeenCalledWith([{ code: shortCode('stop', ID), kind: 'stop', ref_id: ID }], { onConflict: 'code', ignoreDuplicates: true })
    expect(await saveShortCodes(db, [])).toBeNull()
  })
})

describe('/l/<code>', () => {
  const go = (n?: string[], ua?: string) => click(req(ua), { params: Promise.resolve({ code, n }) })
  it('goes to the campaign’s link and records a person’s click', async () => {
    expect((await go()).headers.get('location')).toBe('https://shop.test/a')
    expect((await go(['1'])).headers.get('location')).toBe('https://shop.test/b')
    expect(h.inserts[0]).toMatchObject({ type: 'click', channel: 'sms', recipient_id: 'r1', automatic: false })
  })
  it('marks a scanner, and sends an unknown or bad link home without recording', async () => {
    await go(undefined, 'curl/8')
    expect(h.inserts[0]).toMatchObject({ automatic: true })
    h.inserts = []
    expect((await go(['9'])).headers.get('location')).toBe('https://site.test/')
    expect((await go(['x'])).headers.get('location')).toBe('https://site.test/')
    h.ref = null
    expect((await go()).headers.get('location')).toBe('https://site.test/')
    expect(h.inserts).toHaveLength(0)
  })
})

describe('/u/<code>', () => {
  const ctx = (c: string) => ({ params: Promise.resolve({ code: c }) })
  it('asks first, and unsubscribes only on POST', async () => {
    const page = await stopPage(req(), ctx(shortCode('stop', ID)))
    expect(await page.text()).toContain('Stop getting these text messages?')
    expect(h.updates).toHaveLength(0)
    expect((await stop(req(), ctx(shortCode('stop', ID)))).status).toBe(200)
    expect(h.updates).toEqual(['contacts'])
  })
  it('refuses a code that is not ours', async () => {
    h.ref = null
    expect((await stop(req(), ctx('Ab3dEf9kQ2'))).status).toBe(404)
    expect((await stopPage(req(), ctx('nope'))).status).toBe(404)
    expect(h.updates).toHaveLength(0)
  })
})
