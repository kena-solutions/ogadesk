import { beforeEach, describe, expect, it, vi } from 'vitest'

const calls = vi.hoisted(() => ({ update: [] as unknown[], eq: [] as unknown[], in: [] as unknown[], table: '' }))
const guard = vi.hoisted(() => vi.fn(async (_role: string, run: (a: string, u: string) => Promise<object>) => Response.json(await run('acct', 'user'))))
vi.mock('@/lib/channels/email/route-helpers', () => ({ withEmail: guard }))
vi.mock('@/lib/channels/sms/route-helpers', () => ({ withSms: guard }))
vi.mock('@/lib/flows/admin-client', () => ({
  supabaseAdmin: () => ({
    from: (t: string) => {
      calls.table = t
      const q: Record<string, unknown> = {}
      q.update = (v: unknown) => (calls.update.push(v), q)
      q.eq = (...a: unknown[]) => (calls.eq.push(a), q)
      q.in = (...a: unknown[]) => (calls.in.push(a), q)
      q.select = async () => ({ data: [{ id: 'x' }, { id: 'y' }], error: null })
      return q
    },
  }),
}))

import { POST } from './route'

const A = '11111111-2222-3333-4444-555555555555'
const B = '11111111-2222-3333-4444-555555555556'
const post = (body: unknown) => POST(new Request('http://x/api/templates/category', { method: 'POST', body: JSON.stringify(body) }))

beforeEach(() => { calls.update = []; calls.eq = []; calls.in = []; guard.mockClear() })

describe('POST /api/templates/category', () => {
  it('changes only the label, inside this workspace, for the ids given', async () => {
    const res = await post({ channel: 'email', ids: [A, B, A], category: 'transactional' })
    expect(await res.json()).toEqual({ updated: 2 })
    expect(calls.table).toBe('email_templates')
    expect(calls.update).toEqual([{ category: 'transactional' }])
    expect(calls.eq).toEqual([['account_id', 'acct']])
    expect(calls.in).toEqual([['id', [A, B]]])
    expect(guard).toHaveBeenCalledWith('admin', expect.any(Function))
  })
  it('works for SMS too', async () => {
    await post({ channel: 'sms', ids: [A], category: 'marketing' })
    expect(calls.table).toBe('sms_templates')
  })
  it('refuses anything else without touching the database', async () => {
    for (const bad of [
      { channel: 'whatsapp', ids: [A], category: 'marketing' },
      { channel: 'email', ids: [A], category: 'utility' },
      { channel: 'email', ids: [], category: 'marketing' },
      { channel: 'email', ids: ['nope'], category: 'marketing' },
      { channel: 'email', ids: Array.from({ length: 101 }, (_, i) => `11111111-2222-3333-4444-${String(i).padStart(12, '0')}`), category: 'marketing' },
      null,
    ]) expect((await post(bad)).status).toBe(400)
    expect(guard).not.toHaveBeenCalled()
  })
})
