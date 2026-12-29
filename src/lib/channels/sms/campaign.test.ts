import type { SupabaseClient } from '@supabase/supabase-js'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { dispatchWebhookEvent } from '@/lib/webhooks/deliver'
import { AtError, type AtClient, type AtRecipient } from './africastalking'
import { createSmsCampaign, deliverSmsChunk, pickSender } from './campaign'

vi.mock('@/lib/seo', () => ({ SITE_URL: 'https://site.test' }))

const ACC = 'acc-1'
const CAMP = '0b7f7a52-2f1c-4c53-9a0e-3b6c1f1d2a10'
const C1 = '11111111-1111-4111-8111-111111111111'
const C2 = '22222222-2222-4222-8222-222222222222'
const sender = { id: 's1', value: 'SENDER', kind: 'alphanumeric', countries: [], is_default: true }
const rates = [{ country: 'KE', dial_code: '254', credits_per_part: 1, cost_usd_per_part: null, allowed: true }]

interface Call { table: string; op: string; arg?: unknown; eqs: Record<string, unknown> }

/** Records every write (with its eq filters); reads answer from `data`; rpc from `rpcs`. */
function fakeDb(data: Record<string, unknown>, rpcs: Record<string, (args: Record<string, unknown>) => unknown> = {}) {
  const calls: Call[] = []
  const rpcCalls: { name: string; args: Record<string, unknown> }[] = []
  const db = {
    from: (table: string) => {
      const ctx: Call = { table, op: 'select', eqs: {} }
      const q: Record<string, unknown> = {}
      for (const m of ['select', 'is', 'like', 'in', 'not', 'order', 'limit', 'neq']) q[m] = () => q
      q.eq = (k: string, v: unknown) => ((ctx.eqs[k] = v), q)
      for (const m of ['update', 'insert', 'delete']) q[m] = (arg?: unknown) => ((ctx.op = m), (ctx.arg = arg), q)
      q.maybeSingle = async () => ({ data: (data[table] as unknown[] | undefined)?.[0] ?? data[table] ?? null })
      q.single = async () => (ctx.op !== 'select' && calls.push({ ...ctx }), { data: { id: 'new-campaign' }, error: null })
      q.then = (resolve: (v: unknown) => void) => {
        if (ctx.op !== 'select') calls.push({ ...ctx })
        resolve({ data: ctx.op === 'select' ? data[table] ?? [] : null, error: null, count: 0 })
      }
      return q
    },
    rpc: async (name: string, args: Record<string, unknown>) => (rpcCalls.push({ name, args }), { data: rpcs[name]?.(args) ?? null, error: null }),
  }
  return { db: db as unknown as SupabaseClient, calls, rpcCalls }
}

const contact = (id: string, phone: string | null, extra: Record<string, unknown> = {}) => ({ id, name: 'Amina Yusuf', email: null, phone, blocked_at: null, email_unsubscribed_at: null, sms_unsubscribed_at: null, ...extra })
const recipient = (rid: string, c: ReturnType<typeof contact>) => ({ id: rid, contact_id: c.id, contact: c })
const row = { id: 'o1', account_id: ACC, channel: 'sms' as const, conversation_id: null, message_id: null, payload: { campaignId: CAMP }, status: 'sending' as const, attempts: 1, throttled: 0, expires_at: '', idempotency_key: `camp:${CAMP}:0` }
const accepted = (id: string): AtRecipient => ({ statusCode: 101, number: '+254700000001', status: 'Success', cost: 'KES 0.8000', messageId: id })
const base = (extra: Record<string, unknown> = {}) => ({
  campaigns: { id: CAMP, status: 'sending', body: 'Hi {{first_name}}', sender_id: null },
  sms_sender_ids: [sender], sms_country_rates: rates, outbound_messages: [], ...extra,
})
const claim = () => ({ claim_sms_credits_for: () => ({ free: 0, paid: 1 }) })

vi.mock('@/lib/webhooks/deliver', () => ({ dispatchWebhookEvent: vi.fn(async () => undefined) }))

describe('createSmsCampaign', () => {
  const input = { name: 'N', templateId: 't1', audience: { type: 'all' } as never, permissionConfirmed: true }
  it('copies a ready template and picks the sender', async () => {
    const { db, calls } = fakeDb({ sms_templates: { id: 't1', body: 'Hello', status: 'ready' }, sms_sender_ids: [sender] })
    await createSmsCampaign(db, ACC, 'u1', input)
    expect(calls.find((c) => c.op === 'insert')!.arg).toMatchObject({ channel: 'sms', body: 'Hello', sms_template_id: 't1', sender_id: 's1', links: [] })
  })
  it('never leaves a {{param.x}} tag in the text: its fallback, or nothing', async () => {
    const { db, calls } = fakeDb({ sms_templates: { id: 't1', body: 'Hi {{param.n | default: "there"}}, ref {{param.id}}', status: 'ready' }, sms_sender_ids: [sender] })
    await createSmsCampaign(db, ACC, 'u1', input)
    expect(calls.find((c) => c.op === 'insert')!.arg).toMatchObject({ body: 'Hi there, ref' })
  })
  it('needs a ready template of this workspace and a sender', async () => {
    const ok = { sms_templates: { id: 't1', body: 'Hello', status: 'ready' }, sms_sender_ids: [sender] }
    await expect(createSmsCampaign(fakeDb({ ...ok, sms_templates: { id: 't1', body: 'x', status: 'ready', category: 'transactional' } }).db, ACC, null, input)).rejects.toThrow('API')
    await expect(createSmsCampaign(fakeDb({ sms_sender_ids: [sender] }).db, ACC, null, input)).rejects.toThrow('not found')
    await expect(createSmsCampaign(fakeDb({ ...ok, sms_templates: { id: 't1', body: 'x', status: 'review' } }).db, ACC, null, input)).rejects.toThrow('ready')
    await expect(createSmsCampaign(fakeDb({ ...ok, sms_sender_ids: [] }).db, ACC, null, input)).rejects.toMatchObject({ code: 'no_sender' })
  })
})

describe('pickSender', () => {
  it('takes the chosen one, else the first (the default sorts first), and null for a chosen one that is off', async () => {
    const other = { ...sender, id: 's2', value: 'OTHER', is_default: false }
    const { db } = fakeDb({ sms_sender_ids: [sender, other] })
    expect((await pickSender(db))?.id).toBe('s1')
    expect((await pickSender(db, 's2'))?.id).toBe('s2')
    expect(await pickSender(db, 'gone')).toBeNull()
  })
})

describe('deliverSmsChunk', () => {
  let sent: { message: string; senderId: string; to: string[] }[]
  const at = (answer: (to: string) => AtRecipient[] | Error): AtClient => ({
    send: async (input) => {
      sent.push(input)
      const a = answer(input.to[0]!)
      if (a instanceof Error) throw a
      return a
    },
  })
  beforeEach(() => { sent = [] })

  it('texts a valid number with the name and a stop link, spends the credits, and records the id and cost', async () => {
    const c = contact(C1, '+254700000001')
    const { db, calls, rpcCalls } = fakeDb(base({ campaign_recipients: [recipient('r1', c)] }), claim())
    const out = await deliverSmsChunk(db, at(() => [accepted('ATX1')]), row)
    expect(out).toEqual({ state: 'sent', providerId: null })
    expect(sent).toHaveLength(1)
    expect(sent[0]!.to).toEqual(['+254700000001'])
    expect(sent[0]!.senderId).toBe('SENDER')
    expect(sent[0]!.message).toMatch(/^Hi Amina\nStop: https:\/\/site\.test\/api\/unsubscribe\//)
    expect(rpcCalls.find((r) => r.name === 'claim_sms_credits_for')!.args).toMatchObject({ p_account: ACC, p_n: 1, p_recipient: 'r1', p_parts: 1 })
    const updates = calls.filter((x) => x.table === 'campaign_recipients' && x.op === 'update')
    // Marked sent before the request, then given the provider id and cost.
    expect(updates[0]!.arg).toMatchObject({ status: 'sent', parts: 1, credits_paid: 1 })
    expect(updates[1]!.arg).toMatchObject({ provider_id: 'ATX1', cost_amount: 0.8, cost_currency: 'KES' })
    expect(rpcCalls.some((r) => r.name === 'release_sms_credits')).toBe(false)
  })

  it('swaps a link in the text for a tracked short link', async () => {
    const c = contact(C1, '+254700000001')
    const { db } = fakeDb(base({ campaigns: { id: CAMP, status: 'sending', body: 'Shop https://shop.test/a', sender_id: null, links: ['https://shop.test/a'] }, campaign_recipients: [recipient('11111111-2222-4333-8444-555555555555', c)] }), claim())
    await deliverSmsChunk(db, at(() => [accepted('ATX1')]), row)
    expect(sent[0]!.message).toMatch(/^Shop https:\/\/site\.test\/api\/s\/[\w-]{22}\.[\w-]{8}\/0\n/)
    expect(sent[0]!.message).not.toContain('shop.test')
  })

  it('skips a bad number, a country that is not allowed, an opted-out contact and a person with no credits, without texting them', async () => {
    const people = [contact(C1, 'call me'), contact(C2, '+14155550000'), contact('33333333-3333-4333-8333-333333333333', '+254700000003', { sms_unsubscribed_at: 'x' }), contact('44444444-4444-4444-8444-444444444444', '+254700000004')]
    const { db, calls } = fakeDb(base({ campaign_recipients: people.map((p, i) => recipient(`r${i}`, p)) }), { claim_sms_credits_for: () => null })
    await deliverSmsChunk(db, at(() => [accepted('x')]), row)
    expect(sent).toHaveLength(0)
    const reasons = calls.filter((x) => x.table === 'campaign_recipients' && x.op === 'update').map((x) => (x.arg as { skip_reason: string }).skip_reason)
    expect(reasons).toEqual(['invalid_number', 'country', 'unsubscribed', 'no_credits'])
  })

  it('gives credits back and marks the person failed when the number is refused, and opts out a blocked number', async () => {
    const c = contact(C1, '+254700000001')
    const { db, calls, rpcCalls } = fakeDb(base({ campaign_recipients: [recipient('r1', c)] }), claim())
    await deliverSmsChunk(db, at(() => [{ ...accepted(''), statusCode: 406, status: 'UserInBlacklist' }]), row)
    expect(rpcCalls.find((r) => r.name === 'release_sms_credits')!.args).toEqual({ p_account: ACC, p_free: 0, p_paid: 1 })
    expect(calls.some((x) => x.table === 'campaign_recipients' && (x.arg as { status?: string }).status === 'failed')).toBe(true)
    expect(calls.some((x) => x.table === 'contacts' && 'sms_unsubscribed_at' in (x.arg as object))).toBe(true)
  })

  it('holds the chunk and puts the person back when our own SMS account has no balance', async () => {
    const c = contact(C1, '+254700000001')
    const { db, calls, rpcCalls } = fakeDb(base({ campaign_recipients: [recipient('r1', c), recipient('r2', contact(C2, '+254700000002'))] }), claim())
    const out = await deliverSmsChunk(db, at(() => [{ ...accepted(''), statusCode: 405, status: 'InsufficientBalance' }]), row)
    expect(out).toMatchObject({ state: 'queued', throttled: false })
    expect(rpcCalls.filter((r) => r.name === 'release_sms_credits').length).toBeGreaterThanOrEqual(1)
    expect(calls.some((x) => (x.arg as { status?: string }).status === 'pending')).toBe(true)
    expect(calls.some((x) => (x.arg as { status?: string }).status === 'failed')).toBe(false)
  })

  it('never sends again or refunds when there is no answer', async () => {
    const c = contact(C1, '+254700000001')
    const { db, calls, rpcCalls } = fakeDb(base({ campaign_recipients: [recipient('r1', c)] }), claim())
    const out = await deliverSmsChunk(db, at(() => new AtError('timeout', 0)), row)
    expect(out).toEqual({ state: 'sent', providerId: null })
    expect(rpcCalls.some((r) => r.name === 'release_sms_credits')).toBe(false)
    const updates = calls.filter((x) => x.table === 'campaign_recipients' && x.op === 'update')
    expect(updates.at(-1)!.arg).toMatchObject({ error: 'No answer from the SMS service' })
    expect(updates.some((x) => (x.arg as { status?: string }).status === 'pending')).toBe(false)
  })

  it('treats an HTTP 404 from the SMS service as failed and gives the credits back', async () => {
    const c = contact(C1, '+254700000001')
    const { db, calls, rpcCalls } = fakeDb(base({ campaign_recipients: [recipient('r1', c)] }), claim())
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await deliverSmsChunk(db, at(() => new AtError('The SMS service answered 404', 404)), row)
    expect(rpcCalls.filter((r) => r.name === 'release_sms_credits')).toHaveLength(1)
    const last = calls.filter((x) => x.table === 'campaign_recipients' && x.op === 'update').at(-1)!.arg as { status: string; error: string; credits_paid: number }
    expect(last).toMatchObject({ status: 'failed', credits_paid: 0 })
    expect(last.error).toContain('404')
  })

  it('holds and puts the person back on a 401 or 429, with the credits returned', async () => {
    for (const code of [401, 429]) {
      const c = contact(C1, '+254700000001')
      const { db, calls, rpcCalls } = fakeDb(base({ campaign_recipients: [recipient('r1', c)] }), claim())
      vi.spyOn(console, 'error').mockImplementation(() => {})
      const out = await deliverSmsChunk(db, at(() => new AtError(`answered ${code}`, code)), row)
      expect(out).toMatchObject({ state: 'queued' })
      expect(rpcCalls.some((r) => r.name === 'release_sms_credits')).toBe(true)
      expect(calls.some((x) => (x.arg as { status?: string }).status === 'pending')).toBe(true)
      expect(calls.some((x) => (x.arg as { status?: string }).status === 'failed')).toBe(false)
    }
  })

  it('gives the credits back and fails the person on any other HTTP error, 400 and 500 included, and tells webhooks', async () => {
    for (const code of [400, 500, 503]) {
      vi.mocked(dispatchWebhookEvent).mockClear()
      vi.spyOn(console, 'error').mockImplementation(() => {})
      const c = contact(C1, '+254700000001')
      const { db, calls, rpcCalls } = fakeDb(base({ campaign_recipients: [recipient('r1', c)] }), claim())
      await deliverSmsChunk(db, at(() => new AtError(`The SMS service answered ${code}`, code)), row)
      expect(rpcCalls.filter((r) => r.name === 'release_sms_credits')).toHaveLength(1)
      expect(calls.filter((x) => x.table === 'campaign_recipients' && x.op === 'update').at(-1)!.arg).toMatchObject({ status: 'failed', credits_paid: 0 })
      expect(dispatchWebhookEvent).toHaveBeenCalledWith(expect.anything(), ACC, 'message.status_updated', expect.objectContaining({ channel: 'sms', status: 'failed', recipient_id: 'r1' }))
    }
  })

  it('gives back credits an earlier attempt took when the person can no longer be texted', async () => {
    const c = contact(C1, '+254700000001', { sms_unsubscribed_at: 'x' })
    const { db, rpcCalls } = fakeDb(base({ campaign_recipients: [{ ...recipient('r1', c), credits_free: 1, credits_paid: 2 }] }), claim())
    await deliverSmsChunk(db, at(() => [accepted('x')]), row)
    expect(sent).toHaveLength(0)
    expect(rpcCalls.find((r) => r.name === 'release_sms_credits')!.args).toEqual({ p_account: ACC, p_free: 1, p_paid: 2 })
  })

  it('holds when no sender ID is available and does nothing for a cancelled campaign', async () => {
    const c = contact(C1, '+254700000001')
    const none = fakeDb(base({ sms_sender_ids: [], campaign_recipients: [recipient('r1', c)] }), claim())
    expect(await deliverSmsChunk(none.db, at(() => [accepted('x')]), row)).toMatchObject({ state: 'queued' })
    const cancelled = fakeDb(base({ campaigns: { id: CAMP, status: 'cancelled', body: 'x', sender_id: null }, campaign_recipients: [recipient('r1', c)] }), claim())
    expect(await deliverSmsChunk(cancelled.db, at(() => [accepted('x')]), row)).toEqual({ state: 'sent', providerId: null })
    expect(sent).toHaveLength(0)
  })
})
