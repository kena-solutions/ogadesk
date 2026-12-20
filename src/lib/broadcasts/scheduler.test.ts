import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { resolveAudienceContacts } from '@/lib/broadcast-audience'
import { actOnRepeat, deleteScheduled, ScheduleError } from './manage'
import { materializeRepeats, REPEAT_GRACE_MS } from './scheduler'

type Row = Record<string, unknown>

/** Just enough of the query builder, over arrays. */
function fakeDb(tables: Record<string, Row[]>) {
  const from = (name: string) => {
    const rows = (tables[name] ??= [])
    const filters: ((r: Row) => boolean)[] = []
    let op: 'select' | 'update' | 'insert' | 'delete' = 'select'
    let values: Row = {}
    let one = false
    let window: [number, number] | null = null
    const run = () => {
      if (op === 'insert') {
        const row = { id: `new-${rows.length + 1}`, ...values }
        rows.push(row)
        return { data: one ? row : [row], error: null }
      }
      let hit = rows.filter((r) => filters.every((f) => f(r)))
      if (op === 'update') hit.forEach((r) => Object.assign(r, values))
      if (op === 'delete') hit.forEach((r) => rows.splice(rows.indexOf(r), 1))
      if (window) hit = hit.slice(window[0], window[1] + 1)
      return { data: one ? (hit[0] ?? null) : hit, error: null }
    }
    const q: Record<string, unknown> = {
      select: () => q,
      insert: (v: Row) => ((op = 'insert'), (values = v), q),
      update: (v: Row) => ((op = 'update'), (values = v), q),
      delete: () => ((op = 'delete'), q),
      eq: (k: string, v: unknown) => (filters.push((r) => r[k] === v), q),
      in: (k: string, v: unknown[]) => (filters.push((r) => v.includes(r[k])), q),
      lte: (k: string, v: string) => (filters.push((r) => String(r[k]) <= v), q),
      // Only the sender's lock uses or().
      or: () => (filters.push((r) => !r.delivery_locked_at), q),
      order: () => q,
      limit: () => q,
      range: (a: number, b: number) => ((window = [a, b]), q),
      single: () => ((one = true), q),
      maybeSingle: () => ((one = true), q),
      then: (ok: (v: unknown) => unknown, no?: (e: unknown) => unknown) => Promise.resolve(run()).then(ok, no),
    }
    return q
  }
  return { from } as unknown as SupabaseClient
}

const now = new Date('2026-12-21T08:00:30.000Z')
const schedule = (over: Row = {}): Row => ({
  id: 's1', account_id: 'a1', user_id: 'u1', name: 'Weekly', template_name: 't', template_language: 'en_US',
  frequency: 'daily', weekdays: [], month_day: null, send_time: '09:00', timezone: 'Africa/Lagos', ends_on: null,
  max_runs: null, run_count: 0, status: 'active', next_run_at: '2026-12-21T08:00:00.000Z', audience_filter: { type: 'all' },
  ...over,
})

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

describe('materializeRepeats', () => {
  it('creates one run and moves the schedule on, however often it is ticked', async () => {
    const tables = { broadcast_schedules: [schedule()], broadcasts: [] as Row[] }
    const db = fakeDb(tables)
    expect(await materializeRepeats(db, now)).toBe(1)
    expect(await materializeRepeats(db, now)).toBe(0)
    expect(tables.broadcasts).toHaveLength(1)
    expect(tables.broadcasts[0]).toMatchObject({ schedule_id: 's1', status: 'scheduled', server_delivery: true, scheduled_at: '2026-12-21T08:00:00.000Z' })
    expect(tables.broadcast_schedules[0]).toMatchObject({ run_count: 1, status: 'active', next_run_at: '2026-12-22T08:00:00.000Z' })
  })

  it('ends after the last run', async () => {
    const tables = { broadcast_schedules: [schedule({ max_runs: 1 })], broadcasts: [] as Row[] }
    await materializeRepeats(fakeDb(tables), now)
    expect(tables.broadcast_schedules[0]).toMatchObject({ status: 'ended', next_run_at: null })
    expect(tables.broadcasts).toHaveLength(1)
  })

  it('skips a run that is far too late, and says so', async () => {
    const late = new Date(Date.parse('2026-12-21T08:00:00.000Z') + REPEAT_GRACE_MS + 60_000)
    const tables = { broadcast_schedules: [schedule()], broadcasts: [] as Row[], notifications: [] as Row[] }
    expect(await materializeRepeats(fakeDb(tables), late)).toBe(0)
    expect(tables.broadcasts).toHaveLength(0)
    expect(tables.notifications[0]).toMatchObject({ type: 'broadcast_skipped', user_id: 'u1' })
  })
})

describe('changing what is scheduled', () => {
  it('refuses once the sender has picked it up, and for another workspace', async () => {
    const tables = {
      broadcasts: [
        { id: 'busy', account_id: 'a1', status: 'scheduled', delivery_locked_at: now.toISOString() },
        { id: 'gone', account_id: 'a1', status: 'sending' },
        { id: 'theirs', account_id: 'a2', status: 'scheduled' },
      ] as Row[],
    }
    for (const id of ['busy', 'gone', 'theirs']) {
      await expect(deleteScheduled(fakeDb(tables), 'a1', id, now)).rejects.toMatchObject({ code: 'locked' })
    }
    expect(tables.broadcasts).toHaveLength(3)
  })

  it('cannot touch another workspace’s repeat', async () => {
    const db = fakeDb({ broadcast_schedules: [schedule({ account_id: 'a2' })] })
    await expect(actOnRepeat(db, 'a1', 's1', 'pause', now)).rejects.toBeInstanceOf(ScheduleError)
  })
})

describe('audience for a server send', () => {
  const contacts = [
    { id: 'c1', account_id: 'a1', phone: '+1' },
    { id: 'c2', account_id: 'a2', phone: '+2' },
    { id: 'c3', account_id: 'a1', phone: '+3' },
  ]
  const none = async () => []
  const ids = async (audience: Parameters<typeof resolveAudienceContacts>[1], opts: Parameters<typeof resolveAudienceContacts>[3], tables: Record<string, Row[]> = {}) =>
    (await resolveAudienceContacts(fakeDb({ contacts: [...contacts], ...tables }), audience, none, opts)).map((c) => c.id)

  it('never leaves the account, whatever was stored', async () => {
    expect(await ids({ type: 'all' }, { accountId: 'a1' })).toEqual(['c1', 'c3'])
    expect(await ids({ type: 'contacts', contactIds: ['c1', 'c2'] }, { accountId: 'a1' })).toEqual(['c1'])
    const tags = { contact_tags: [{ contact_id: 'c2', tag_id: 't' }, { contact_id: 'c3', tag_id: 't' }] }
    expect(await ids({ type: 'tags', tagIds: ['t'] }, { accountId: 'a1' }, tags)).toEqual(['c3'])
  })
})
