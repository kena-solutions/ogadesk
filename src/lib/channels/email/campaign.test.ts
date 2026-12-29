import type { SupabaseClient } from '@supabase/supabase-js'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { CHUNK_SIZE, cancelCampaign, createCampaign, deliverCampaignChunk, startCampaign } from './campaign'
import { PostShibaError, type BulkEmail, type PostShibaClient } from './postshiba'

const audience = vi.hoisted(() => ({ contacts: [] as Record<string, unknown>[] }))
const asked = vi.hoisted(() => ({ audience: null as unknown }))
vi.mock('@/lib/broadcast-audience', () => ({ resolveAudienceContacts: async (_db: unknown, a: unknown) => ((asked.audience = a), audience.contacts) }))
vi.mock('@/lib/billing/entitlements', () => ({ getEntitlements: async () => ({ limits: {}, planName: 'Free' }) }))
const enqueued = vi.hoisted(() => [] as { id: string; wait: number }[])
const single = vi.hoisted(() => ({ mode: 'bulk' as string, sent: [] as { id: string; body: Record<string, unknown> }[], outcome: (_id: string): unknown => ({ state: 'sent', providerId: 'pm-1' }) }))
vi.mock('@/lib/outbound/queue', () => ({
  enqueueOutbound: async (id: string, wait: number) => (enqueued.push({ id, wait }), true),
  sendQueuedEmail: async (_c: unknown, id: string, p: { body: string }) => (single.sent.push({ id, body: JSON.parse(p.body) }), single.outcome(id)),
}))
vi.mock('@/lib/platform-config', () => ({ metaValue: async (key: string) => (key === 'EMAIL_CAMPAIGN_MODE' ? single.mode : key === 'POSTSHIBA_CLUSTER_ID' ? 'cl-1' : undefined) }))

const ACC = 'acc-1'
const CAMP = '0b7f7a52-2f1c-4c53-9a0e-3b6c1f1d2a10'

/** A table-by-table fake: every call is recorded, reads answer from `data`. */
function fakeDb(data: Record<string, unknown>, rpcs: Record<string, unknown> = {}) {
  const calls: { table: string; op: string; arg?: unknown }[] = []
  const db = {
    from: (table: string) => {
      let returned: unknown = undefined
      const q: Record<string, unknown> = {}
      for (const m of ['select', 'eq', 'is', 'like', 'in', 'not', 'order', 'limit', 'range', 'lt']) q[m] = () => q
      for (const m of ['update', 'insert', 'upsert', 'delete']) q[m] = (arg?: unknown) => (calls.push({ table, op: m, arg }), m === 'upsert' && table === 'outbound_messages' ? (returned = (arg as { idempotency_key: string }[]).map((r) => ({ id: `o:${r.idempotency_key}`, idempotency_key: r.idempotency_key }))) : undefined, q)
      q.maybeSingle = async () => ({ data: (data[table] as unknown[] | undefined)?.[0] ?? data[table] ?? null })
      q.single = async () => ({ data: { id: `${table}-${calls.length}` }, error: null })
      q.then = (resolve: (v: unknown) => void) => resolve({ data: returned ?? data[table] ?? [], error: null, count: 0 })
      return q
    },
    rpc: async (name: string, args: unknown) => (calls.push({ table: 'rpc', op: name, arg: args }), { data: rpcs[name] ?? null, error: null }),
  }
  return { db: db as unknown as SupabaseClient, calls }
}

const mailbox = [{ local_part: 'hi', host: 'x.test', address: 'hi@x.test', sender_name: null, domain: { domain: 'x.test' } }]

describe('createCampaign', () => {
  it('needs a subject and a message, and fixes the links', async () => {
    const { db, calls } = fakeDb({ email_mailboxes: mailbox })
    const input = { name: 'N', subject: 'S', body: 'See https://a.test/x', audience: { type: 'all' } as never, permissionConfirmed: true }
    await expect(createCampaign(db, ACC, null, { ...input, subject: ' ' })).rejects.toThrow('subject')
    await createCampaign(db, ACC, null, input)
    expect(calls.find((c) => c.op === 'insert')!.arg).toMatchObject({ links: ['https://a.test/x'], permission_confirmed: true })
    await expect(createCampaign(fakeDb({}).db, ACC, null, input)).rejects.toMatchObject({ code: 'no_mailbox' })
  })
})

describe('createCampaign from a template', () => {
  const tpl = { id: 't1', subject: 'Hello {{first_name}}', body: 'Hello\nhttps://a.test/x', html: '<p>Hello</p><a href="https://a.test/x">x</a>', preview_text: 'Peek', sender_name: 'Shop', mailbox_id: null, status: 'ready' }
  const input = { name: 'N', templateId: 't1', audience: { type: 'all' } as never, permissionConfirmed: true }
  it('copies the template into the campaign and tracks the links of its html', async () => {
    const { db, calls } = fakeDb({ email_templates: tpl, email_mailboxes: mailbox })
    await createCampaign(db, ACC, null, input)
    expect(calls.find((c) => c.op === 'insert')!.arg).toMatchObject({ subject: 'Hello {{first_name}}', html: tpl.html, preview_text: 'Peek', sender_name: 'Shop', template_id: 't1', links: ['https://a.test/x'] })
  })
  it('never leaves a {{param.x}} tag in the campaign: its fallback, or nothing', async () => {
    const withParams = { ...tpl, subject: 'Order {{param.id | default: "soon"}}', body: 'Ref {{param.id}} done', html: '<p>Ref {{param.id}} <b>{{param.n | default: "you"}}</b></p>', preview_text: '{{param.id}}' }
    const { db, calls } = fakeDb({ email_templates: withParams, email_mailboxes: mailbox })
    await createCampaign(db, ACC, null, input)
    expect(calls.find((c) => c.op === 'insert')!.arg).toMatchObject({ subject: 'Order soon', body: 'Ref  done', html: '<p>Ref  <b>you</b></p>', preview_text: null })
  })
  it('refuses a template that is not ready or not theirs', async () => {
    await expect(createCampaign(fakeDb({ email_templates: { ...tpl, status: 'review' }, email_mailboxes: mailbox }).db, ACC, null, input)).rejects.toThrow('ready')
    await expect(createCampaign(fakeDb({ email_mailboxes: mailbox }).db, ACC, null, input)).rejects.toThrow('not found')
  })
})

describe('startCampaign', () => {
  beforeEach(() => { enqueued.length = 0; single.mode = 'bulk' })
  it('can be started for chosen contacts only, without saving their ids', async () => {
    audience.contacts = [{ id: 'c1', email: 'a@x.test', blocked_at: null, email_unsubscribed_at: null }]
    const { db } = fakeDb({ campaigns: { audience_filter: { type: 'contacts' } } })
    expect(await startCampaign(db, ACC, CAMP, { contactIds: ['c1'] })).toMatchObject({ recipients: 1 })
    expect(asked.audience).toEqual({ type: 'contacts', contactIds: ['c1'] })
  })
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
    const keys = calls.filter((c) => c.table === 'outbound_messages' && c.op === 'upsert').flatMap((c) => (c.arg as { idempotency_key: string }[]).map((r) => r.idempotency_key))
    expect(keys).toEqual([`camp:${CAMP}:0`, `camp:${CAMP}:1`, `camp:${CAMP}:2`])
    expect(calls.find((c) => c.table === 'campaigns' && c.op === 'update')!.arg).toMatchObject({ send_mode: 'bulk' })
  })
  it('cuts an SMS campaign into chunks of 50 on the sms channel and skips numbers that cannot be texted', async () => {
    audience.contacts = [
      ...Array.from({ length: 120 }, (_, i) => ({ id: `c${i}`, phone: `+2547000000${String(i).padStart(2, '0')}`, blocked_at: null, sms_unsubscribed_at: null })),
      { id: 'bad', phone: 'call me' }, { id: 'us', phone: '+14155550000' }, { id: 'none', phone: null }, { id: 'out', phone: '+254711111111', sms_unsubscribed_at: 'x' },
    ]
    const { db, calls } = fakeDb({ campaigns: { audience_filter: { type: 'all' }, channel: 'sms' }, sms_country_rates: [{ country: 'KE', dial_code: '254', credits_per_part: 1, cost_usd_per_part: null, allowed: true }] })
    expect(await startCampaign(db, ACC, CAMP)).toEqual({ recipients: 120, skipped: 4, chunks: 3 })
    const rows = calls.filter((c) => c.table === 'campaign_recipients' && c.op === 'upsert').flatMap((c) => c.arg as { skip_reason: string | null }[])
    expect(rows.filter((r) => r.skip_reason).map((r) => r.skip_reason).sort()).toEqual(['country', 'invalid_number', 'no_address', 'unsubscribed'])
    const chunks = calls.filter((c) => c.table === 'outbound_messages' && c.op === 'upsert').flatMap((c) => c.arg as { channel: string }[])
    expect(chunks.map((c) => c.channel)).toEqual(['sms', 'sms', 'sms'])
  })
  it('in single mode cuts chunks of 50, puts only the first few on the queue and spaces the rest', async () => {
    single.mode = 'single'
    audience.contacts = Array.from({ length: 2600 }, (_, i) => ({ id: `c${i}`, email: `p${i}@x.test`, blocked_at: null, email_unsubscribed_at: null }))
    const { db, calls } = fakeDb({ campaigns: { audience_filter: { type: 'all' } } })
    expect(await startCampaign(db, ACC, CAMP)).toEqual({ recipients: 2600, skipped: 0, chunks: 52 })
    expect(calls.find((c) => c.table === 'campaigns' && c.op === 'update')!.arg).toMatchObject({ send_mode: 'single' })
    const rows = calls.filter((c) => c.table === 'outbound_messages' && c.op === 'upsert').flatMap((c) => c.arg as { next_attempt_at: string }[])
    expect(rows).toHaveLength(52)
    expect(Date.parse(rows[1]!.next_attempt_at) - Date.parse(rows[0]!.next_attempt_at)).toBe(5_000)
    expect(enqueued).toHaveLength(20)
    expect(enqueued[2]).toMatchObject({ wait: 10_000 })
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
    expect(body).not.toHaveProperty('tenant')
    expect(body).toMatchObject({ reference: `camp:${CAMP}:0`, from: '"Acme" <hi@x.test>', reply_to: 'hi@mail.x.test' })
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

  describe('in single mode', () => {
    const campaign = { ...base.campaigns, send_mode: 'single', html: '<p>Hi {{first_name | default: "there"}}</p>', body: 'Hi', subject: 'Hello {{first_name | default: "there"}}' }
    const setup = (recipients: unknown[]) => fakeDb({ ...base, campaigns: campaign, campaign_recipients: recipients }, { claim_email_sends: { plan: recipients.length, credit: 0, short: 0 } })
    beforeEach(() => { single.sent.length = 0; single.outcome = () => ({ state: 'sent', providerId: 'pm-1' }) })

    it('sends one email per person with the tenant, their own details and an idempotency key, and records each result', async () => {
      const { db, calls } = setup([recipient('a'), { ...recipient('b'), contact: { ...recipient('b').contact, name: null } }])
      expect(await deliverCampaignChunk(db, client(), row())).toMatchObject({ state: 'sent' })
      expect(single.sent.map((s) => s.id).sort()).toEqual(['camp-a', 'camp-b'])
      const a = single.sent.find((s) => s.id === 'camp-a')!.body as { to: string[]; subject: string; html: string; tenant: string; headers: Record<string, string>; unique_args: Record<string, string> }
      expect(a).toMatchObject({ to: ['a@x.test'], subject: 'Hello Name', tenant: 'ten-1', unique_args: { ogadesk_recipient: 'a' } })
      expect(a.html).toContain('Hi Name')
      expect(a.html).not.toContain('{{')
      expect(a.headers['List-Unsubscribe']).toMatch(/^<.*\/api\/unsubscribe\/.+>$/)
      expect(single.sent.find((s) => s.id === 'camp-b')!.body.subject).toBe('Hello there')
      const saved = calls.filter((x) => x.table === 'campaign_recipients' && x.op === 'upsert').map((x) => x.arg as { id: string; status: string; provider_id?: string })
      expect(saved.filter((r) => r.status === 'sent').map((r) => r.id).sort()).toEqual(['a', 'b'])
    })

    it('refunds the allowance of an email the service refused and stops when asked to slow down', async () => {
      single.outcome = (id) => (id === 'camp-a' ? { state: 'failed', error: 'bad address' } : { state: 'sent', providerId: 'x' })
      const failing = setup([{ ...recipient('a'), claim: 'ok' }])
      expect(await deliverCampaignChunk(failing.db, client(), row())).toMatchObject({ state: 'sent' })
      expect(failing.calls.find((x) => x.op === 'release_email_sends')!.arg).toMatchObject({ p_plan: 1, p_credit: 0 })
      expect(failing.calls.filter((x) => x.table === 'campaign_recipients' && x.op === 'upsert').at(-1)!.arg).toMatchObject({ id: 'a', status: 'failed' })

      single.sent.length = 0
      single.outcome = () => ({ state: 'queued', waitMs: 60_000, throttled: true, error: 'slow down' })
      const slow = setup(Array.from({ length: 30 }, (_, i) => recipient(`r${i}`)))
      expect(await deliverCampaignChunk(slow.db, client(), row())).toMatchObject({ state: 'queued', throttled: true })
      expect(single.sent.length).toBeLessThanOrEqual(8)
      expect(slow.calls.some((x) => x.table === 'campaign_recipients' && x.op === 'upsert' && (x.arg as { status?: string }).status === 'sent')).toBe(false)
    })

    it('never sends again an email whose answer was lost', async () => {
      single.outcome = () => ({ state: 'uncertain', error: 'timeout' })
      const { db, calls } = setup([recipient('a')])
      await deliverCampaignChunk(db, client(), row())
      expect(calls.filter((x) => x.table === 'campaign_recipients' && x.op === 'upsert').at(-1)!.arg).toMatchObject({ id: 'a', status: 'sent' })
      expect(calls.some((x) => x.op === 'release_email_sends')).toBe(false)
    })
  })
})

describe('cancelCampaign', () => {
  it('stops a sending campaign, skips who is left and gives their allowance back', async () => {
    const { db, calls } = fakeDb({ campaigns: { id: CAMP }, campaign_recipients: [{ id: 'a', claim: 'ok' }, { id: 'b', claim: 'credit' }, { id: 'c', claim: 'ok' }, { id: 'd', claim: null }] }, {})
    expect(await cancelCampaign(db, ACC, CAMP)).toEqual({ cancelled: 4 })
    expect(calls.find((c) => c.table === 'campaigns' && c.op === 'update')!.arg).toMatchObject({ status: 'cancelled' })
    expect(calls.find((c) => c.op === 'release_email_sends')!.arg).toEqual({ p_account: ACC, p_plan: 2, p_credit: 1 })
    expect(calls.some((c) => c.table === 'outbound_messages' && c.op === 'delete')).toBe(true)
    expect(calls.some((c) => c.table === 'campaign_recipients' && c.op === 'update' && (c.arg as { skip_reason?: string }).skip_reason === 'cancelled')).toBe(true)
  })
  it('refuses a campaign that is not sending, or not theirs', async () => {
    await expect(cancelCampaign(fakeDb({}).db, ACC, CAMP)).rejects.toMatchObject({ code: 'not_found' })
  })
})
