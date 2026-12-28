import { beforeEach, describe, expect, it, vi } from 'vitest'

const queued = vi.hoisted(() => [] as { key: string; message: { to: { email: string }; headers?: Record<string, string> } }[])
vi.mock('@/lib/email/queue', () => ({
  sender: async () => ({ email: 'hello@ogadesk.test' }),
  person: async (_db: unknown, id: string) => ({ email: `${id}@example.com`, name: id, locale: 'en' }),
  queue: async (_db: unknown, message: never, key: string) => (queued.push({ message, key }), true),
}))
vi.mock('@/lib/crm/registry', () => ({ isEmailEnabled: async () => true }))
vi.mock('@/lib/email/platform', () => ({ sendPlatformEmail: vi.fn(async () => ({ ok: true })) }))
vi.mock('@/lib/channels/access', () => ({ channelState: async () => ({ visible: ['whatsapp'] }) }))
vi.mock('@/lib/billing/entitlements', () => ({ getEntitlements: async () => ({ features: {} }) }))

import { runPerformanceReports } from './run'

const zero = {
  contacts: { added: 0, sources: [] },
  inbox: { received: 0, sent: 0, answered: 0, replyMinutes: null, resolved: 0, ticketsResolved: 0 },
  forms: { views: 0, leads: 0, topForm: null },
  broadcasts: { whatsapp: { sent: 0, delivered: 0, read: 0, replied: 0 }, email: { sent: 0, delivered: 0, opened: 0, clicked: 0 }, sms: { sent: 0, delivered: 0 } },
  sales: { created: 0, won: 0, wonValue: 0 },
  ai: { replies: 0, handoffs: 0, automationRuns: 0, flowRuns: 0 },
}

function fakeDb(sends: { account_id: string; kind: string; period_end: string }[]) {
  const rows: Record<string, unknown[]> = {
    account_members: [{ user_id: 'owner' }, { user_id: 'optedout' }],
    profiles: [{ user_id: 'optedout', notification_prefs: { performance_report: { email: false } } }],
  }
  const settings = { weekly_enabled: true, weekly_days: [1], monthly_enabled: false, send_hour: 8, weekly_sections: ['contacts', 'next'], intro: '', test_requested_at: null }
  return {
    rpc: async (name: string) => ({
      data: name === 'report_settings' ? settings : name === 'report_accounts' ? [{ id: 'acc', timezone: 'UTC' }] : { current: zero, previous: zero, waiting: 0, setup: {} },
      error: null,
    }),
    from(table: string) {
      const result = { data: table === 'report_sends' ? sends : (rows[table] ?? []), error: null }
      const chain: Record<string, unknown> = {
        select: () => chain, eq: () => chain, in: () => chain, is: () => chain,
        maybeSingle: async () => ({ data: { name: 'Acme', default_currency: 'NGN', timezone: 'UTC', use_cases: ['sales'] }, error: null }),
        insert: async (row: (typeof sends)[number]) => (sends.push(row), { error: null }),
        update: (patch: object) => ({ match: async () => (Object.assign(sends.at(-1)!, patch), { error: null }) }),
        then: (resolve: (v: unknown) => unknown) => resolve(result),
      }
      return chain
    },
  }
}

describe('sending the reports', () => {
  beforeEach(() => void (queued.length = 0))

  it('emails those who have not switched it off, once for the period', async () => {
    const sends: { account_id: string; kind: string; period_end: string }[] = []
    const db = fakeDb(sends) as never
    const monday = new Date('2027-01-04T09:00:00Z')

    expect(await runPerformanceReports(db, monday)).toEqual({ sent: 1, failed: 0 })
    expect(queued.map((q) => q.message.to.email)).toEqual(['owner@example.com'])
    expect(queued[0]!.message.headers?.['List-Unsubscribe']).toContain('/api/reports/unsubscribe/owner.')
    expect(sends).toEqual([{ account_id: 'acc', kind: 'weekly', period_end: '2027-01-04', recipients: 1 }])

    expect(await runPerformanceReports(db, monday)).toEqual({ sent: 0, failed: 0 })
    expect(queued).toHaveLength(1)
  })
})
