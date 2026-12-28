import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

import { assertFeature } from '@/lib/billing/entitlements'
import { channelState } from '@/lib/channels/access'
import { CampaignError, createCampaign, startCampaign } from '@/lib/channels/email/campaign'
import { createSmsCampaign } from '@/lib/channels/sms/campaign'
import { runCampaignRepeat } from './campaign-run'
import { createCampaignRepeat, type CampaignRepeatInput } from './manage'
import { materializeRepeats, type ScheduleRow } from './scheduler'

vi.mock('@/lib/auth/suspension', () => ({ AccountSuspendedError: class extends Error {}, assertAccountNotSuspended: vi.fn() }))
vi.mock('@/lib/billing/entitlements', () => ({ FeatureLockedError: class extends Error {}, PlanLimitError: class extends Error {}, assertFeature: vi.fn(), getLimit: vi.fn() }))
vi.mock('@/lib/channels/access', () => ({ channelState: vi.fn() }))
vi.mock('@/lib/channels/sms/access', () => ({ smsAccess: vi.fn(async () => ({ enabled: true })) }))
vi.mock('@/lib/channels/sms/campaign', () => ({ createSmsCampaign: vi.fn() }))
vi.mock('@/lib/channels/email/from', () => ({ resolveFrom: vi.fn(async () => ({ from: 'a@b.co' })) }))
vi.mock('@/lib/channels/email/campaign', () => ({
  CampaignError: class extends Error {
    constructor(readonly code: string) {
      super(code)
    }
  },
  createCampaign: vi.fn(),
  startCampaign: vi.fn(),
}))

/** Records writes; every read of a table answers with `rows[table]`. */
function fakeDb(rows: Record<string, unknown> = {}) {
  const writes: { table: string; op: string; values?: Record<string, unknown> }[] = []
  const from = (table: string) => {
    let data = rows[table] ?? null
    const q: Record<string, unknown> = {
      insert: (values: Record<string, unknown>) => (writes.push({ table, op: 'insert', values }), (data = { id: 'new-1' }), q),
      update: (values: Record<string, unknown>) => (writes.push({ table, op: 'update', values }), (data = [{ id: 's1' }]), q),
      delete: () => (writes.push({ table, op: 'delete' }), q),
      then: (ok: (v: unknown) => unknown) => Promise.resolve({ data, error: null }).then(ok),
    }
    for (const m of ['select', 'eq', 'lte', 'order', 'limit', 'single', 'maybeSingle']) q[m] = () => q
    return q
  }
  return { db: { from } as unknown as SupabaseClient, writes }
}

const now = new Date('2026-12-21T08:00:30.000Z')
const schedule = (over: Partial<ScheduleRow> = {}) =>
  ({
    id: 's1', account_id: 'a1', user_id: 'u1', name: 'Weekly', channel: 'email', email_template_id: 'et1', frequency: 'daily',
    weekdays: [], send_time: '09:00', timezone: 'Africa/Lagos', run_count: 0, status: 'active', max_runs: null, ends_on: null,
    next_run_at: '2026-12-21T08:00:00.000Z', audience_filter: { type: 'all', skipBadEmails: true }, audience_contact_ids: null, ...over,
  }) as ScheduleRow

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(channelState).mockResolvedValue({ visible: ['email'] } as never)
  vi.mocked(createCampaign).mockResolvedValue({ id: 'c1' })
  vi.mocked(createSmsCampaign).mockResolvedValue({ id: 'c2' })
  vi.mocked(startCampaign).mockResolvedValue({ recipients: 2, skipped: 0, chunks: 1 })
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

describe('runCampaignRepeat', () => {
  it('makes and starts an email campaign from the template', async () => {
    expect(await runCampaignRepeat(fakeDb().db, schedule(), now)).toBe('sent')
    expect(createCampaign).toHaveBeenCalledWith(expect.anything(), 'a1', 'u1', expect.objectContaining({ templateId: 'et1', name: 'Weekly', skipBadAddresses: true, permissionConfirmed: true }))
    expect(startCampaign).toHaveBeenCalledWith(expect.anything(), 'a1', 'c1')
  })

  it('texts for an SMS repeat', async () => {
    expect(await runCampaignRepeat(fakeDb().db, schedule({ channel: 'sms', sms_template_id: 'st1' }), now)).toBe('sent')
    expect(createSmsCampaign).toHaveBeenCalledWith(expect.anything(), 'a1', 'u1', expect.objectContaining({ templateId: 'st1' }))
    expect(createCampaign).not.toHaveBeenCalled()
  })

  it('does nothing without its template or channel', async () => {
    expect(await runCampaignRepeat(fakeDb().db, schedule({ email_template_id: null }), now)).toBe('template')
    vi.mocked(channelState).mockResolvedValue({ visible: [] } as never)
    expect(await runCampaignRepeat(fakeDb().db, schedule(), now)).toBe('unavailable')
    expect(createCampaign).not.toHaveBeenCalled()
  })

  it('removes the draft when nobody can be reached', async () => {
    vi.mocked(startCampaign).mockRejectedValue(new CampaignError('no_recipients', 'nobody'))
    const { db, writes } = fakeDb()
    expect(await runCampaignRepeat(db, schedule(), now)).toBe('no_contacts')
    expect(writes).toContainEqual({ table: 'campaigns', op: 'delete' })
  })
})

describe('materializeRepeats for a campaign', () => {
  it('starts a campaign, not a WhatsApp broadcast', async () => {
    const { db, writes } = fakeDb({ broadcast_schedules: [schedule()] })
    expect(await materializeRepeats(db, now)).toBe(1)
    expect(writes.some((w) => w.table === 'broadcasts')).toBe(false)
  })

  it('tells the creator when a run could not happen', async () => {
    const { db, writes } = fakeDb({ broadcast_schedules: [schedule({ email_template_id: null })] })
    expect(await materializeRepeats(db, now)).toBe(0)
    expect(writes.find((w) => w.table === 'notifications')?.values).toMatchObject({ type: 'broadcast_skipped', user_id: 'u1' })
  })
})

describe('createCampaignRepeat', () => {
  const input: CampaignRepeatInput = {
    channel: 'email', name: ' Weekly ', templateId: 'et1', audience: { type: 'all' }, permissionConfirmed: true, skipBadAddresses: true,
    when: { mode: 'repeat', frequency: 'daily', time: '09:00' },
  }
  const tables = { email_templates: { name: 'News', status: 'ready' }, accounts: { timezone: 'Africa/Lagos' } }

  it('saves the rule with its channel and template', async () => {
    const { db, writes } = fakeDb(tables)
    await createCampaignRepeat(db, 'a1', 'u1', input, now)
    expect(assertFeature).toHaveBeenCalledWith(db, 'a1', 'broadcast_recurring')
    expect(writes[0].values).toMatchObject({
      channel: 'email', name: 'Weekly', template_name: 'News', email_template_id: 'et1', sms_template_id: null,
      audience_filter: { type: 'all', skipBadEmails: true }, next_run_at: '2026-12-22T08:00:00.000Z',
    })
  })

  it('refuses a template that is not ready or transactional, or a closed channel', async () => {
    await expect(createCampaignRepeat(fakeDb({ email_templates: { name: 'News', status: 'ready', category: 'transactional' } }).db, 'a1', 'u1', input, now)).rejects.toMatchObject({ code: 'template_missing' })
    await expect(createCampaignRepeat(fakeDb({ email_templates: { name: 'News', status: 'draft' } }).db, 'a1', 'u1', input, now)).rejects.toMatchObject({ code: 'template_missing' })
    vi.mocked(channelState).mockResolvedValue({ visible: [] } as never)
    await expect(createCampaignRepeat(fakeDb(tables).db, 'a1', 'u1', input, now)).rejects.toMatchObject({ code: 'unavailable' })
  })
})
