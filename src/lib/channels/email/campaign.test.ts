import type { SupabaseClient } from '@supabase/supabase-js'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { CHUNK_SIZE, createCampaign, deliverCampaignChunk, startCampaign } from './campaign'
import { PostShibaError, type BulkEmail, type PostShibaClient } from './postshiba'

const audience = vi.hoisted(() => ({ contacts: [] as Record<string, unknown>[] }))
vi.mock('@/lib/broadcast-audience', () => ({ resolveAudienceContacts: async () => audience.contacts }))
vi.mock('@/lib/billing/entitlements', () => ({ getEntitlements: async () => ({ limits: {}, planName: 'Free' }) }))
const enqueued = vi.hoisted(() => [] as { id: string; wait: number }[])
vi.mock('@/lib/outbound/queue', () => ({ enqueueOutbound: async (id: string, wait: number) => (enqueued.push({ id, wait }), true) }))

const ACC = 'acc-1'
const CAMP = '0b7f7a52-2f1c-4c53-9a0e-3b6c1f1d2a10'

/** A table-by-table fake: every call is recorded, reads answer from `data`. */
function fakeDb(data: Record<string, unknown>, rpcs: Record<string, unknown> = {}) {
  const calls: { table: string; op: string; arg?: unknown }[] = []
  const db = {
    from: (table: string) => {
      const q: Record<string, unknown> = {}
      for (const m of ['select', 'eq', 'is', 'like', 'in', 'not', 'order', 'limit', 'range', 'lt']) q[m] = () => q
      for (const m of ['update', 'insert', 'upsert', 'delete']) q[m] = (arg?: unknown) => (calls.push({ table, op: m, arg }), q)
      q.maybeSingle = async () => ({ data: (data[table] as unknown[] | undefined)?.[0] ?? data[table] ?? null })
      q.single = async () => ({ data: { id: `${table}-${calls.length}` }, error: null })
      q.then = (resolve: (v: unknown) => void) => resolve({ data: data[table] ?? [], error: null, count: 0 })
      return q
    },
    rpc: async (name: string, args: unknown) => (calls.push({ table: 'rpc', op: name, arg: args }), { data: rpcs[name] ?? null, error: null }),
  }
  return { db: db as unknown as SupabaseClient, calls }
}

describe('createCampaign', () => {
  it('needs permission, a subject and a message, and fixes the links', async () => {
    const { db, calls } = fakeDb({})
    const input = { name: 'N', subject: 'S', body: 'See https://a.test/x', audience: { type: 'all' } as never, permissionConfirmed: true }
    await expect(createCampaign(db, ACC, null, { ...input, permissionConfirmed: false })).rejects.toThrow('agreed')
    await expect(createCampaign(db, ACC, null, { ...input, subject: ' ' })).rejects.toThrow('subject')
    await createCampaign(db, ACC, null, input)
    expect(calls.find((c) => c.op === 'insert')!.arg).toMatchObject({ links: ['https://a.test/x'], permission_confirmed: true })
  })
})

describe('startCampaign', () => {
  beforeEach(() => { enqueued.length = 0 })
  it('puts 2,300 people into three chunks, skips the unreachable and spaces the chunks', async () => {
    audience.contacts = [
      ...Array.from({ length: 2300 }, (_, i) => ({ id: `c${i}`, email: `p${i}@x.test`, blocked_at: null, email_unsubscribed_at: null })),
      { id: 'u', email: 'u@x.test', email_unsubscribed_at: 'x' },
      { id: 'n', email: null },
    ]
    const { db, calls } = fakeDb({ campaigns: { audience_filter: { type: 'all' } } })
    const out = await startCampaign(db, ACC, CAMP)
    expect(out).toEqual({ recipients: 2300, skipped: 2, chunks: 3 })
    const rows = calls.filter((c) => c.table === 'campaign_recipients' && c.op === 'upsert').flatMap((c) => c.arg as { status: string; chunk: number | null; skip_reason: string | null }[])
    expect(rows.filter((r) => r.chunk === 2)).toHaveLength(2300 - 2 * CHUNK_SIZE)
    expect(rows.filter((r) => r.status === 'skipped').map((r) => r.skip_reason).sort()).toEqual(['no_address', 'unsubscribed'])
    expect(enqueued.map((e) => e.wait)).toEqual([0, 30_000, 60_000])
    const keys = calls.filter((c) => c.table === 'outbound_messages' && c.op === 'insert').map((c) => (c.arg as { idempotency_key: string }).idempotency_key)
    expect(keys).toEqual([`camp:${CAMP}:0`, `camp:${CAMP}:1`, `camp:${CAMP}:2`])
  })
  it('refuses a campaign nobody can receive and puts it back as a draft', async () => {
    audience.contacts = [{ id: 'u', email: 'u@x.test', email_unsubscribed_at: 'x' }]
    const { db, calls } = fakeDb({ campaigns: { audience_filter: {} } })
    await expect(startCampaign(db, ACC, CAMP)).rejects.toThrow('Nobody')
    expect(calls.filter((c) => c.table === 'campaigns' && c.op === 'update').at(-1)!.arg).toMatchObject({ status: 'draft' })
  })
})

describe('deliverCampaignChunk', () => {
  const recipient = (id: string, email = `${id}@x.test`) => ({ id, contact_id: `ct-${id}`, claim: null, contact: { name: `Name ${id}`, email, phone: null, blocked_at: null, email_unsubscribed_at: null, sms_unsubscribed_at: null } })
  const base = {
    campaigns: { id: CAMP, status: 'sending', subject: 'Hi {{name}}', body: 'Hello', mailbox_id: null },
    email_mailboxes: [{ local_part: 'hi', host: 'mail.x.test', address: 'hi@mail.x.test', sender_name: 'Acme', domain: { domain: 'x.test' } }],
    email_tenants: { postshiba_tenant_id: 'ten-1' },
    accounts: { name: 'Acme' },
  }
  const row = (attempts = 1) => ({ id: 'o1', account_id: ACC, channel: 'email', conversation_id: null, message_id: null, payload: { campaignId: CAMP }, status: 'sending', attempts, throttled: 0, expires_at: '', idempotency_key: `camp:${CAMP}:0`, source: 'campaign' }) as never
  const client = (over: Partial<PostShibaClient> = {}) => ({ sendBulk: vi.fn(async (b: BulkEmail) => ({ id: 'b1', messages: b.messages.map((m, i) => ({ to: m.to, message_id: `mid-${i}` })) })), findBulk: vi.fn(async () => null), ...over }) as unknown as PostShibaClient & { sendBulk: ReturnType<typeof vi.fn> }

  it('claims once for the chunk, sends one bulk with per-person variables and stores the message ids', async () => {
    const { db, calls } = fakeDb({ ...base, campaign_recipients: [recipient('a'), recipient('b')] }, { claim_email_sends: { plan: 2, credit: 0, short: 0 } })
    const c = client()
    expect(await deliverCampaignChunk(db, c, row())).toMatchObject({ state: 'sent' })
    expect(calls.filter((x) => x.op === 'claim_email_sends')).toHaveLength(1)
    expect((calls.find((x) => x.op === 'claim_email_sends')!.arg as { p_n: number }).p_n).toBe(2)
    const body = c.sendBulk.mock.calls[0]![0] as BulkEmail
    expect(body).toMatchObject({ tenant: 'ten-1', reference: `camp:${CAMP}:0`, from: '"Acme" <hi@x.test>', reply_to: 'hi@mail.x.test' })
    expect(body.headers).toMatchObject({ 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' })
    expect(body.messages[0]!.variables).toMatchObject({ first_name: 'Name' })
    expect(body.messages[0]!.variables!.t).toMatch(/^a\./)
    expect(body.messages[0]!.unique_args).toEqual({ ogadesk_campaign: CAMP, ogadesk_recipient: 'a' })
    const sent = calls.filter((x) => x.table === 'campaign_recipients' && x.op === 'upsert').at(-1)!.arg as { status: string; provider_id: string }[]
    expect(sent.map((r) => [r.status, r.provider_id])).toEqual([['sent', 'mid-0'], ['sent', 'mid-1']])
  })

  it('marks recipients nothing covered as skipped and sends only the covered ones', async () => {
    const { db, calls } = fakeDb({ ...base, campaign_recipients: [recipient('a'), recipient('b'), recipient('c')] }, { claim_email_sends: { plan: 1, credit: 1, short: 1 } })
    const c = client()
    await deliverCampaignChunk(db, c, row())
    expect((c.sendBulk.mock.calls[0]![0] as BulkEmail).messages).toHaveLength(2)
    const skipped = calls.filter((x) => x.table === 'campaign_recipients' && x.op === 'upsert').flatMap((x) => x.arg as { id: string; skip_reason?: string }[]).filter((r) => r.skip_reason)
    expect(skipped).toEqual([expect.objectContaining({ id: 'c', skip_reason: 'no_credits' })])
  })

  it('leaves out someone who unsubscribed after the campaign started', async () => {
    const gone = { ...recipient('b'), contact: { ...recipient('b').contact, email_unsubscribed_at: 'x' } }
    const { db } = fakeDb({ ...base, campaign_recipients: [recipient('a'), gone] }, { claim_email_sends: { plan: 1, credit: 0, short: 0 } })
    const c = client()
    await deliverCampaignChunk(db, c, row())
    expect((c.sendBulk.mock.calls[0]![0] as BulkEmail).messages.map((m) => m.to)).toEqual(['a@x.test'])
  })

  it('after a timeout asks PostShiba by reference and never sends the chunk twice', async () => {
    const { db } = fakeDb({ ...base, campaign_recipients: [{ ...recipient('a'), claim: 'ok' }] })
    const accepted = client({ findBulk: vi.fn(async () => ({ id: 'b1', messages: [{ to: 'a@x.test', message_id: 'm' }] })) })
    expect(await deliverCampaignChunk(db, accepted, row(2))).toMatchObject({ state: 'sent' })
    expect(accepted.sendBulk).not.toHaveBeenCalled()
    const lookupFails = client({ findBulk: vi.fn(async () => { throw new Error('down') }) })
    expect(await deliverCampaignChunk(db, lookupFails, row(2))).toMatchObject({ state: 'queued' })
    expect(lookupFails.sendBulk).not.toHaveBeenCalled()
  })

  it('retries an unanswered send later, holds at the cap, and fails (giving the allowance back) on a refusal', async () => {
    const mk = () => fakeDb({ ...base, campaign_recipients: [recipient('a')] }, { claim_email_sends: { plan: 1, credit: 0, short: 0 } })
    expect(await deliverCampaignChunk(mk().db, client({ sendBulk: vi.fn(async () => { throw new PostShibaError('timeout', 0) }) }), row())).toMatchObject({ state: 'queued', throttled: false })
    expect(await deliverCampaignChunk(mk().db, client({ sendBulk: vi.fn(async () => { throw new PostShibaError('cap', 422, 'too_many_recipients') }) }), row())).toMatchObject({ state: 'queued', waitMs: 3_600_000 })
    const refused = mk()
    expect(await deliverCampaignChunk(refused.db, client({ sendBulk: vi.fn(async () => { throw new PostShibaError('sender not allowed', 403) }) }), row())).toMatchObject({ state: 'failed' })
    expect(refused.calls.find((x) => x.op === 'release_email_sends')!.arg).toMatchObject({ p_plan: 1, p_credit: 0 })
  })
})
