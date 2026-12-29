import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({
  email: vi.fn(),
  sms: vi.fn(),
  seen: [] as unknown[][],
}))
const guard = async (...args: unknown[]) => {
  m.seen.push(args)
  return Response.json(await (args[1] as (a: string, u: string) => Promise<object>)('acct', 'user'))
}
vi.mock('@/lib/channels/email/route-helpers', () => ({ withEmail: (...a: unknown[]) => guard(...a) }))
vi.mock('@/lib/channels/sms/route-helpers', () => ({ withSms: (...a: unknown[]) => guard(...a) }))
vi.mock('@/lib/flows/admin-client', () => ({ supabaseAdmin: () => ({}) }))
vi.mock('@/lib/channels/email/from', () => ({ listFromOptions: m.email }))
vi.mock('@/lib/channels/sms/campaign', () => ({ listSmsSenders: m.sms }))

import { GET } from './route'

const get = (q: string) => GET(new Request(`http://x/api/templates/senders${q}`))

beforeEach(() => { m.seen.length = 0 })

describe('GET /api/templates/senders', () => {
  it('lists the email addresses, the first being the default, for any member', async () => {
    m.email.mockResolvedValue([{ address: 'hi@shop.com', name: 'Shop' }, { address: 'help@shop.com', name: null }])
    const res = await get('?channel=email')
    expect(await res.json()).toEqual({ senders: [{ value: 'hi@shop.com', name: 'Shop' }, { value: 'help@shop.com' }], default: 'hi@shop.com' })
    expect(m.seen[0]).toEqual(['viewer', expect.any(Function), { read: true }])
  })
  it('lists the SMS sender IDs', async () => {
    m.sms.mockResolvedValue([{ value: 'ACME' }, { value: 'OTHER' }])
    expect(await (await get('?channel=sms')).json()).toEqual({ senders: [{ value: 'ACME' }, { value: 'OTHER' }], default: 'ACME' })
  })
  it('has no default when nothing is set up', async () => {
    m.sms.mockResolvedValue([])
    expect(await (await get('?channel=sms')).json()).toEqual({ senders: [], default: null })
  })
  it('refuses any other channel', async () => {
    expect((await get('?channel=whatsapp')).status).toBe(400)
    expect((await get('')).status).toBe(400)
  })
})
