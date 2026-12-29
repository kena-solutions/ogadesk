import type { SupabaseClient } from '@supabase/supabase-js'
import { describe, expect, it } from 'vitest'

import { planSchedules, resolveAudience } from './schedule-runner'

type Row = Record<string, unknown>

/** Every query on a table answers with that table's rows; writes are recorded. */
function fakeDb(tables: Record<string, Row[]>, claimed = true) {
  const writes: { table: string; type: string; payload: unknown }[] = []
  const db = {
    from: (table: string) => {
      let type = 'select'
      const chain: Record<string, unknown> = {
        then: (done: (r: unknown) => unknown) => done({ data: tables[table] ?? [], error: null }),
        maybeSingle: async () => ({ data: claimed ? { id: 'x' } : null, error: null }),
      }
      for (const m of ['select', 'eq', 'neq', 'in', 'is', 'lt', 'or', 'order', 'range', 'limit']) chain[m] = () => chain
      for (const m of ['insert', 'update']) chain[m] = (payload: unknown) => ((type = m), writes.push({ table, type, payload }), chain)
      return chain
    },
  } as unknown as SupabaseClient
  return { db, writes }
}

const NOW = new Date('2026-03-02T09:00:30Z')
const config = { frequency: 'daily', time: '09:00', timezone: 'UTC', audience: { type: 'tag', tag_ids: ['t'] } }
const automation = (next_run_at: string | null, trigger_config: Row = config) => ({
  id: 'au', account_id: 'ac', user_id: 'u', trigger_config, next_run_at, updated_at: '2026-03-02T08:58:00Z',
})
const contacts = { contact_tags: [{ contact_id: 'c1' }, { contact_id: 'c1' }, { contact_id: 'c2' }], contacts: [{ id: 'c1' }] }

describe('planSchedules', () => {
  it('first only works out the next time, counted from the last change', async () => {
    const { db, writes } = fakeDb({ automations: [automation(null)] })
    expect(await planSchedules(db, NOW)).toBe(0)
    expect(writes).toEqual([{ table: 'automations', type: 'update', payload: { next_run_at: '2026-03-02T09:00:00.000Z' } }])
  })

  it('queues each reachable contact once when due, and moves the time on', async () => {
    const { db, writes } = fakeDb({ automations: [automation('2026-03-02T09:00:00Z')], ...contacts })
    expect(await planSchedules(db, NOW)).toBe(1)
    expect(writes[0].payload).toEqual({ next_run_at: '2026-03-03T09:00:00.000Z' })
    expect(writes[1].payload).toMatchObject([{ contact_id: 'c1', status: 'queued', context: { scheduled_start: true } }])
  })

  it('queues nothing when another tick claimed the run, or the schedule is an old cron string', async () => {
    const lost = fakeDb({ automations: [automation('2026-03-02T09:00:00Z')], ...contacts }, false)
    expect(await planSchedules(lost.db, NOW)).toBe(0)
    const old = fakeDb({ automations: [automation(null, { schedule: '0 9 * * *' })] })
    expect(await planSchedules(old.db, NOW)).toBe(0)
    expect(old.writes).toEqual([])
  })
})

describe('quiet conversations', () => {
  const audience = { type: 'quiet', quiet_days: 3, channels: ['whatsapp'] } as const
  const run = (lastInbound: string) =>
    resolveAudience(
      fakeDb({
        conversations: [{ id: 'cv', contact_id: 'c1', channel: 'whatsapp', last_inbound_at: lastInbound }],
        automation_logs: [{ contact_id: 'c1', created_at: '2026-02-20T00:00:00Z' }],
        contacts: [{ id: 'c1' }],
      }).db,
      { id: 'au', account_id: 'ac' },
      { ...audience, channels: [...audience.channels] },
      NOW,
    )

  it('runs again only after the customer has written', async () => {
    expect(await run('2026-02-19T00:00:00Z')).toEqual([])
    expect(await run('2026-02-21T00:00:00Z')).toMatchObject([{ contactId: 'c1', conversationId: 'cv', channel: 'whatsapp' }])
  })
})
