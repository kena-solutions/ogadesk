import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeDb, type Row } from '@/test-utils/fake-db'

let mailOn = true
vi.mock('@/lib/crm/registry', () => ({ isEmailEnabled: () => mailOn, isCrmEnabled: () => true }))
vi.mock('@/lib/crm', () => ({ scheduleFlush: () => {} }))
vi.mock('./platform', () => ({ platformSender: async () => ({ email: 'hello@ogadesk.com', name: 'OgaDesk', replyTo: null }) }))
vi.mock('@/lib/billing/entitlements', () => ({ getEntitlements: async () => ({ planName: 'Free', limits: {}, features: {} }) }))

const { sendNotice } = await import('./notify')

const template = (over: Row = {}): Row => ({ id: 't1', account_id: 'a1', name: 'Promo', status: 'ready', issues: [], review_note: null, reviewed_at: null, updated_at: '2026-12-27T10:00:00Z', ...over })

function makeDb(tables: Record<string, Row[]> = {}) {
  return new FakeDb(
    {
      rpc: {
        platform_alert_emails: () => ['ops@ogadesk.com'],
        campaign_stats: () => ({ recipients: { delivered: 2, sent: 1, failed: 1, skipped: 1 }, skipped: { unsubscribed: 1 }, events: { open: 2, click: 1 } }),
      },
    },
    {
      crm_outbox: [],
      accounts: [{ id: 'a1', name: 'Acme', owner_user_id: 'u1' }],
      profiles: [
        { user_id: 'u1', full_name: 'Ada Obi', email: 'ada@acme.com', locale: 'en' },
        { user_id: 'u2', full_name: 'Bola Ade', email: 'bola@acme.com', locale: 'fr' },
      ],
      account_members: [{ account_id: 'a1', user_id: 'u1' }, { account_id: 'a1', user_id: 'u2' }],
      ...tables,
    },
  )
}

const sent = (db: FakeDb) => db.rows('crm_outbox').map((r) => r.payload as { to: { email: string }; subject: string; text: string })
const to = (db: FakeDb) => sent(db).map((m) => m.to.email).sort()
const job = (type: string, over: Record<string, unknown> = {}) => ({ type, channel: 'email', id: 't1', ...over })
const results = (source: string, id: string) => ({ type: 'send_results', source, id, finishedAt: '2026-12-27T10:00:00Z' })

beforeEach(() => {
  mailOn = true
})

describe('template notices', () => {
  it('tells the owner a passing template was created', async () => {
    const db = makeDb({ email_templates: [template()] })
    expect(await sendNotice(db.asClient(), job('template_created'))).toBe(true)
    expect(to(db)).toEqual(['ada@acme.com'])
    expect(sent(db)[0].subject).toBe('Template "Promo" was created')
  })

  it('alerts the platform and tells the owner when a new template needs review', async () => {
    const db = makeDb({ sms_templates: [template({ status: 'review', issues: ['Looks like a loan offer'] })] })
    await sendNotice(db.asClient(), job('template_created', { channel: 'sms' }))
    expect(to(db)).toEqual(['ada@acme.com', 'ops@ogadesk.com'])
    const alert = sent(db).find((m) => m.to.email === 'ops@ogadesk.com')!
    expect(alert.text).toContain('Acme has an SMS template')
    expect(alert.text).toContain('Looks like a loan offer')
    expect(alert.text).toContain('https://admin.ogadesk.com/dashboard/email-templates')
  })

  it('alerts only the platform when an edit lands in review', async () => {
    const db = makeDb({ email_templates: [template({ status: 'review' })] })
    await sendNotice(db.asClient(), job('template_review'))
    expect(to(db)).toEqual(['ops@ogadesk.com'])
  })

  it('tells the owner the decision, with the reviewer\'s note', async () => {
    const db = makeDb({ email_templates: [template({ status: 'blocked', review_note: 'No link shorteners', reviewed_at: '2026-12-27T11:00:00Z' })] })
    await sendNotice(db.asClient(), job('template_decided'))
    expect(to(db)).toEqual(['ada@acme.com'])
    expect(sent(db)[0].subject).toBe('Template "Promo" was rejected')
    expect(sent(db)[0].text).toContain('No link shorteners')
  })

  it('says nothing twice, or about a blocked or deleted template', async () => {
    const decided = makeDb({ email_templates: [template({ reviewed_at: '2026-12-27T11:00:00Z' })] })
    expect(await sendNotice(decided.asClient(), job('template_created'))).toBe(false)
    const blocked = makeDb({ email_templates: [template({ status: 'blocked' })] })
    expect(await sendNotice(blocked.asClient(), job('template_created'))).toBe(false)
    expect(await sendNotice(makeDb({ email_templates: [] }).asClient(), job('template_created'))).toBe(false)
    const twice = makeDb({ email_templates: [template()] })
    await sendNotice(twice.asClient(), job('template_created'))
    await sendNotice(twice.asClient(), job('template_created'))
    expect(sent(twice)).toHaveLength(1)
  })

  it('does nothing while email is not set up', async () => {
    mailOn = false
    expect(await sendNotice(makeDb({ email_templates: [template()] }).asClient(), job('template_created'))).toBe(false)
  })
})

describe('send results', () => {
  const broadcast: Row = { id: 'b1', account_id: 'a1', user_id: 'u2', name: 'June offer', status: 'sent', error_message: null, total_recipients: 3, sent_count: 2, delivered_count: 2, read_count: 1, replied_count: 0, failed_count: 1 }

  it('sends the breakdown to the owner and the sender, each in their language', async () => {
    const db = makeDb({ broadcasts: [broadcast], broadcast_recipients: [{ broadcast_id: 'b1', status: 'failed', error_message: 'Number not on WhatsApp' }] })
    await sendNotice(db.asClient(), results('broadcast', 'b1'))
    expect(to(db)).toEqual(['ada@acme.com', 'bola@acme.com'])
    const owner = sent(db).find((m) => m.to.email === 'ada@acme.com')!
    expect(owner.text).toContain('Delivered: 2')
    expect(owner.text).toContain('Failed, Number not on WhatsApp: 1')
    expect(owner.text).toContain('/broadcasts/b1')
    expect(sent(db).find((m) => m.to.email === 'bola@acme.com')!.subject).toContain('Résultats')
  })

  it('emails the owner once when they sent it, and nobody who has left', async () => {
    const own = makeDb({ broadcasts: [{ ...broadcast, user_id: 'u1' }], broadcast_recipients: [] })
    await sendNotice(own.asClient(), results('broadcast', 'b1'))
    expect(to(own)).toEqual(['ada@acme.com'])
    const left = makeDb({ broadcasts: [broadcast], broadcast_recipients: [], account_members: [] })
    await sendNotice(left.asClient(), results('broadcast', 'b1'))
    expect(to(left)).toEqual(['ada@acme.com'])
  })

  it('says why a run that sent nothing stopped', async () => {
    const db = makeDb({ broadcasts: [{ ...broadcast, user_id: 'u1', status: 'failed', error_message: 'no_contacts' }], broadcast_recipients: [] })
    await sendNotice(db.asClient(), results('broadcast', 'b1'))
    expect(sent(db)[0].subject).toBe('"June offer" could not be sent')
    expect(sent(db)[0].text).not.toContain('no_contacts')
  })

  it('reports an email campaign with opens, clicks and skips', async () => {
    const db = makeDb({ campaigns: [{ id: 'c1', account_id: 'a1', created_by: 'u1', name: 'News', channel: 'email', status: 'sent', total_recipients: 5 }], campaign_recipients: [] })
    await sendNotice(db.asClient(), results('campaign', 'c1'))
    const text = sent(db)[0].text
    for (const line of ['Recipients: 5', 'Sent: 3', 'Delivered: 2', 'Opened: 2', 'Clicked: 1', 'Failed: 1']) expect(text).toContain(line)
    expect(text).toContain('/broadcasts/email/c1')
    expect(text).toMatch(/Skipped, .+: 1/)
  })

  it('waits for nothing: a run that is sending again or was cancelled is skipped', async () => {
    const db = makeDb({ broadcasts: [{ ...broadcast, status: 'sending' }] })
    expect(await sendNotice(db.asClient(), results('broadcast', 'b1'))).toBe(false)
  })
})
