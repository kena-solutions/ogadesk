// What goes into one workspace's report: which sections and lines it sees, and what to suggest next. Pure.

import { isFeatureEnabled, type FeatureId } from '@/lib/features/use-cases'

export interface Figures {
  contacts: { added: number; sources: { name: string; count: number }[] }
  inbox: { received: number; sent: number; answered: number; replyMinutes: number | null; resolved: number; ticketsResolved: number }
  forms: { views: number; leads: number; topForm: { name: string; leads: number } | null }
  broadcasts: {
    whatsapp: { sent: number; delivered: number; read: number; replied: number }
    email: { sent: number; delivered: number; opened: number; clicked: number }
    sms: { sent: number; delivered: number }
  }
  sales: { created: number; won: number; wonValue: number }
  ai: { replies: number; handoffs: number; automationRuns: number; flowRuns: number }
}

export interface ReportData {
  current: Figures
  previous: Figures
  waiting: number
  setup: Record<'contacts' | 'whatsapp' | 'forms' | 'broadcasts' | 'deals' | 'ai' | 'automations' | 'team', boolean>
}

export interface Workspace {
  useCases: string[]
  /** Channels the workspace sees. */
  channels: string[]
  /** Whether its plan includes a feature (`plans.features`). */
  has: (planFeature: string) => boolean
}

export interface Line {
  /** Label under `Emails.performance.rows`. */
  key: string
  value: number
  /** The period before; absent when a change means nothing (e.g. "still waiting"). */
  previous?: number
  format?: 'minutes' | 'money' | 'percent'
  /** A name to put in the label (a lead source or a form). */
  name?: string
}

export interface Section {
  id: 'contacts' | 'inbox' | 'forms' | 'broadcasts' | 'sales' | 'ai'
  lines: Line[]
}

export type NextStep = 'contacts' | 'whatsapp' | 'forms' | 'broadcasts' | 'deals' | 'ai' | 'automations' | 'team'

export const STEP_PATHS: Record<NextStep, string> = {
  contacts: '/contacts', whatsapp: '/settings?tab=whatsapp', forms: '/forms', broadcasts: '/broadcasts',
  deals: '/pipelines', ai: '/agents', automations: '/automations', team: '/settings?tab=members',
}

const MAX_STEPS = 3

function gates(w: Workspace) {
  const on = (feature: FeatureId, plan?: string) => isFeatureEnabled(feature, w.useCases, w.channels) && (!plan || w.has(plan))
  const channel = (c: string) => w.channels.includes(c)
  return {
    inbox: on('nav.inbox'),
    forms: on('nav.forms', 'forms'),
    whatsapp: channel('whatsapp') && on('action.createBroadcast', 'broadcasts'),
    email: channel('email') && on('action.emailCampaign', 'broadcasts'),
    sms: on('action.smsCampaign', 'broadcasts'),
    sales: on('nav.pipelines'),
    ai: on('nav.aiAgents', 'ai_assistant'),
    automations: on('nav.automations', 'automations'),
  }
}

/** The sections asked for, in the order asked, keeping only what this workspace has. */
export function buildSections(data: ReportData, w: Workspace, wanted: string[]): Section[] {
  const g = gates(w)
  const c = data.current
  const p = data.previous
  const line = (key: string, value: number, previous?: number, extra: Partial<Line> = {}): Line => ({ key, value, ...(previous === undefined ? {} : { previous }), ...extra })
  const rate = (f: Figures['forms']) => (f.views ? Math.min(100, Math.round((f.leads / f.views) * 100)) : undefined)
  const make: Record<Section['id'], () => Line[]> = {
    contacts: () => [
      line('contactsAdded', c.contacts.added, p.contacts.added),
      ...c.contacts.sources.map((s) => line('contactsFrom', s.count, undefined, { name: s.name })),
    ],
    inbox: () =>
      !g.inbox ? [] : [
        line('received', c.inbox.received, p.inbox.received),
        line('sent', c.inbox.sent, p.inbox.sent),
        line('answered', c.inbox.answered, p.inbox.answered),
        ...(c.inbox.replyMinutes === null ? [] : [line('replyTime', c.inbox.replyMinutes, p.inbox.replyMinutes ?? undefined, { format: 'minutes' })]),
        line('resolved', c.inbox.resolved, p.inbox.resolved),
        ...(c.inbox.ticketsResolved || p.inbox.ticketsResolved ? [line('ticketsResolved', c.inbox.ticketsResolved, p.inbox.ticketsResolved)] : []),
        line('waiting', data.waiting),
      ],
    forms: () =>
      !g.forms ? [] : [
        line('formViews', c.forms.views, p.forms.views),
        line('formLeads', c.forms.leads, p.forms.leads),
        ...(rate(c.forms) === undefined ? [] : [line('formConversion', rate(c.forms)!, rate(p.forms), { format: 'percent' })]),
        ...(c.forms.topForm ? [line('topForm', c.forms.topForm.leads, undefined, { name: c.forms.topForm.name })] : []),
      ],
    broadcasts: () => {
      const b = c.broadcasts
      const q = p.broadcasts
      return [
        ...(g.whatsapp ? [line('waSent', b.whatsapp.sent, q.whatsapp.sent), line('waDelivered', b.whatsapp.delivered, q.whatsapp.delivered), line('waRead', b.whatsapp.read, q.whatsapp.read), line('waReplied', b.whatsapp.replied, q.whatsapp.replied)] : []),
        ...(g.email ? [line('emailSent', b.email.sent, q.email.sent), line('emailDelivered', b.email.delivered, q.email.delivered), line('emailOpened', b.email.opened, q.email.opened), line('emailClicked', b.email.clicked, q.email.clicked)] : []),
        ...(g.sms && (b.sms.sent || q.sms.sent) ? [line('smsSent', b.sms.sent, q.sms.sent), line('smsDelivered', b.sms.delivered, q.sms.delivered)] : []),
      ]
    },
    sales: () =>
      !g.sales ? [] : [
        line('dealsCreated', c.sales.created, p.sales.created),
        line('dealsWon', c.sales.won, p.sales.won),
        line('wonValue', c.sales.wonValue, p.sales.wonValue, { format: 'money' }),
      ],
    ai: () => [
      ...(g.ai ? [line('aiReplies', c.ai.replies, p.ai.replies), line('handoffs', c.ai.handoffs, p.ai.handoffs)] : []),
      ...(g.automations ? [line('automationRuns', c.ai.automationRuns, p.ai.automationRuns), line('flowRuns', c.ai.flowRuns, p.ai.flowRuns)] : []),
    ],
  }
  return wanted.flatMap((id) => {
    const lines = Object.hasOwn(make, id) ? make[id as Section['id']]() : []
    return lines.length ? [{ id: id as Section['id'], lines }] : []
  })
}

/** Nothing at all happened: the email is then mainly a reminder. */
export function isQuiet(f: Figures): boolean {
  const b = f.broadcasts
  return [f.contacts.added, f.inbox.received, f.inbox.sent, f.inbox.resolved, f.forms.views, f.forms.leads, b.whatsapp.sent, b.email.sent, b.sms.sent, f.sales.created, f.sales.won, f.ai.replies, f.ai.automationRuns, f.ai.flowRuns].every((n) => !n)
}

/** Up to three things the workspace has and has never set up. */
export function nextSteps(data: ReportData, w: Workspace): NextStep[] {
  const g = gates(w)
  const available: [NextStep, boolean][] = [
    ['whatsapp', w.channels.includes('whatsapp')],
    ['contacts', true],
    ['forms', g.forms],
    ['broadcasts', g.whatsapp || g.email],
    ['deals', g.sales],
    ['ai', g.ai],
    ['automations', g.automations],
    ['team', true],
  ]
  return available.filter(([step, on]) => on && !data.setup[step]).map(([step]) => step).slice(0, MAX_STEPS)
}
