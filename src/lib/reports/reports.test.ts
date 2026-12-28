import { describe, expect, it, vi } from 'vitest'

import { renderEmail } from '@/lib/email/render'

import { buildSections, isQuiet, nextSteps, type Figures, type ReportData, type Workspace } from './content'
import { dueReports, monthlyPeriod, weeklyPeriod, type ReportSettings } from './schedule'
import { readReportToken, reportToken } from './unsubscribe'

const settings = (over: Partial<ReportSettings> = {}): ReportSettings => ({
  weekly_enabled: true, weekly_days: [1], monthly_enabled: false, monthly_day: 1, months: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], send_hour: 8,
  weekly_sections: ['contacts', 'inbox', 'forms', 'broadcasts', 'sales', 'ai', 'next'], monthly_sections: [], intro: '',
  test_account_id: null, test_email: null, test_kind: null, test_requested_at: null, ...over,
})

const figures = (over: Partial<Figures> = {}): Figures => ({
  contacts: { added: 0, sources: [] },
  inbox: { received: 0, sent: 0, answered: 0, replyMinutes: null, resolved: 0, ticketsResolved: 0 },
  forms: { views: 0, leads: 0, topForm: null },
  broadcasts: { whatsapp: { sent: 0, delivered: 0, read: 0, replied: 0 }, email: { sent: 0, delivered: 0, opened: 0, clicked: 0 }, sms: { sent: 0, delivered: 0 } },
  sales: { created: 0, won: 0, wonValue: 0 },
  ai: { replies: 0, handoffs: 0, automationRuns: 0, flowRuns: 0 },
  ...over,
})

const data = (current = figures(), setup: Partial<ReportData['setup']> = {}): ReportData => ({
  current, previous: figures(), waiting: 0,
  setup: { contacts: false, whatsapp: false, forms: false, broadcasts: false, deals: false, ai: false, automations: false, team: false, ...setup },
})

const everything: Workspace = { useCases: ['support', 'sales', 'marketing'], channels: ['whatsapp', 'email'], has: () => true }
const developer: Workspace = { useCases: ['developer'], channels: ['whatsapp'], has: () => true }
const ALL_SECTIONS = ['contacts', 'inbox', 'forms', 'broadcasts', 'sales', 'ai']

describe('when a report is due', () => {
  // Monday 4 January 2027.
  const monday = new Date('2027-01-04T09:00:00Z')

  it('waits for the send hour in the workspace time zone', () => {
    expect(dueReports(settings(), 'UTC', new Date('2027-01-04T07:59:00Z'))).toEqual([])
    expect(dueReports(settings(), 'Africa/Lagos', new Date('2027-01-04T07:00:00Z'))).toHaveLength(1)
    expect(dueReports(settings(), 'America/New_York', monday)).toEqual([])
  })

  it('goes only on the chosen days, covering the time since the one before', () => {
    expect(dueReports(settings(), 'UTC', new Date('2027-01-05T09:00:00Z'))).toEqual([])
    const [week] = dueReports(settings(), 'UTC', monday)
    expect([week!.from.toISOString(), week!.to.toISOString(), week!.periodEnd]).toEqual(['2026-12-28T00:00:00.000Z', '2027-01-04T00:00:00.000Z', '2027-01-04'])
    expect(week!.previous.toISOString()).toBe('2026-12-21T00:00:00.000Z')
    // Monday and Thursday: Monday's covers from Thursday.
    expect(weeklyPeriod('2027-01-04', [1, 4], 'UTC').from.toISOString()).toBe('2026-12-31T00:00:00.000Z')
  })

  it('sends monthly only on the day, in a ticked month, for the calendar month before', () => {
    const monthly = settings({ weekly_enabled: false, monthly_enabled: true })
    const first = new Date('2027-01-01T09:00:00Z')
    const [report] = dueReports(monthly, 'UTC', first)
    expect([report!.periodEnd, report!.from.toISOString(), report!.to.toISOString()]).toEqual(['2027-01-01', '2026-12-01T00:00:00.000Z', '2027-01-01T00:00:00.000Z'])
    expect(dueReports({ ...monthly, months: [2] }, 'UTC', first)).toEqual([])
    expect(dueReports(monthly, 'UTC', new Date('2027-01-02T09:00:00Z'))).toEqual([])
    expect(monthlyPeriod('2027-03-15', 'UTC').previous.toISOString()).toBe('2027-01-01T00:00:00.000Z')
  })

  it('falls back to UTC for a zone it does not know, and sends nothing while off', () => {
    expect(dueReports(settings(), 'Not/AZone', monday)).toHaveLength(1)
    expect(dueReports(settings({ weekly_enabled: false }), 'UTC', monday)).toEqual([])
  })
})

describe('what a report shows', () => {
  it('keeps only what the workspace has, in the order asked', () => {
    expect(buildSections(data(), developer, ALL_SECTIONS).map((s) => s.id)).not.toContain('sales')
    expect(buildSections(data(), everything, ['sales', 'contacts']).map((s) => s.id)).toEqual(['sales', 'contacts'])
    expect(buildSections(data(), { ...everything, has: (f) => f !== 'forms' }, ['forms'])).toEqual([])
    const lines = buildSections(data(), { ...everything, channels: ['email'] }, ['broadcasts'])[0]!.lines.map((l) => l.key)
    expect(lines).toContain('emailSent')
    expect(lines).not.toContain('waSent')
  })

  it('knows a quiet period and suggests up to three things never set up', () => {
    expect(isQuiet(figures())).toBe(true)
    expect(isQuiet(figures({ contacts: { added: 1, sources: [] } }))).toBe(false)
    expect(nextSteps(data(figures(), { whatsapp: true }), everything)).toEqual(['contacts', 'forms', 'broadcasts'])
    expect(nextSteps(data(figures(), { contacts: true, whatsapp: true }), developer)).not.toContain('deals')
  })
})

describe('the unsubscribe link', () => {
  it('names one person and cannot be altered', () => {
    vi.stubEnv('ENCRYPTION_KEY', 'a'.repeat(64))
    const id = '11111111-2222-3333-4444-555555555555'
    const token = reportToken(id)
    expect(readReportToken(token)).toBe(id)
    expect(readReportToken(token.replace('1', '9'))).toBeNull()
    expect(readReportToken(`${id}.nope`)).toBeNull()
    vi.unstubAllEnvs()
  })
})

describe('the email', () => {
  const vars = {
    name: 'Ada', workspace: 'Acme', period: 'weekly' as const, from: '2026-12-28T00:00:00.000Z', to: '2027-01-03T23:59:59.999Z', timeZone: 'UTC', currency: 'NGN',
    intro: '', quiet: false, nextSteps: ['forms' as const], unsubscribeUrl: 'https://example.com/u',
    sections: buildSections(data(figures({ sales: { created: 3, won: 1, wonValue: 5000 } })), everything, ['sales']),
  }

  it('shows the figures, the change, the next steps and a way out', async () => {
    const mail = await renderEmail('performance_report', 'en', vars)
    expect(mail.subject).toBe('Your week on OgaDesk: Acme')
    expect(mail.text).toContain('- Deals created: 3 (▲ 3)')
    expect(mail.text).toContain('/forms')
    expect(mail.text).toContain('https://example.com/u')
    expect(mail.html).toContain('href="https://example.com/u"')
  })

  it.each(['en', 'fr', 'es', 'pt', 'ko', 'ar', 'hi', 'id', 'sw'])('has every string in %s', async (locale) => {
    const all = buildSections(
      data(figures({ contacts: { added: 1, sources: [{ name: 'form', count: 1 }] }, inbox: { received: 1, sent: 1, answered: 1, replyMinutes: 3, resolved: 1, ticketsResolved: 1 }, forms: { views: 1, leads: 1, topForm: { name: 'Demo', leads: 1 } }, broadcasts: { whatsapp: { sent: 1, delivered: 1, read: 1, replied: 1 }, email: { sent: 1, delivered: 1, opened: 1, clicked: 1 }, sms: { sent: 1, delivered: 1 } } })),
      everything,
      ALL_SECTIONS,
    )
    const mail = await renderEmail('performance_report', locale, { ...vars, sections: all, nextSteps: ['contacts', 'whatsapp', 'forms', 'broadcasts', 'deals', 'ai', 'automations', 'team'], period: 'monthly', quiet: true })
    expect(mail.subject + mail.text).not.toMatch(/performance\.|\{\w+\}/)
  })
})
