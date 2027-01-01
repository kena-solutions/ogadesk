// Renders the transactional emails in the recipient's language.
//
// Not `getT`: that is fixed to one locale at build time. Here the locale is the
// person's own, so we build a translator per call from a static loader map (a
// static map keeps the catalogues bundler-friendly; dynamic template imports
// would pull all of them in unpredictably).

import { createTranslator } from 'next-intl'
import { isLocale, type Locale } from '@/i18n/locales'
import { parsePlanLimit } from '@/lib/billing/plan-limit'
import { BRAND_NAME, COMPANY_NAME } from '@/lib/brand'
import { skipKey } from '@/lib/campaigns/failures'
import { STEP_PATHS, type Line, type NextStep, type Section } from '@/lib/reports/content'
import { SITE_URL } from '@/lib/seo'
import { layout as themedLayout, type EmailLayout } from './layout'

const LOADERS: Record<Locale, () => Promise<{ default: Record<string, unknown> }>> = {
  en: () => import('../../../messages/en.json'),
  fr: () => import('../../../messages/fr.json'),
  es: () => import('../../../messages/es.json'),
  pt: () => import('../../../messages/pt.json'),
  ko: () => import('../../../messages/ko.json'),
  ar: () => import('../../../messages/ar.json'),
  hi: () => import('../../../messages/hi.json'),
  id: () => import('../../../messages/id.json'),
  sw: () => import('../../../messages/sw.json'),
}

export type EmailKind = 'welcome' | 'quota_80' | 'quota_100' | 'form_code' | 'trial_started' | 'trial_ending' | 'trial_ended' | 'template_status' | 'promise_due' | 'ai_handoff' | 'chat_unseen' | 'lead_digest' | 'whatsapp_connected' | 'ads_connected' | 'email_domain_ready' | 'email_mailbox_ready' | 'email_forward_confirm' | 'confirm_code' | 'channel_template' | 'send_results' | 'performance_report' | 'domain_status'

export interface RenderedEmail {
  subject: string
  html: string
  text: string
}

const layout = (opts: EmailLayout) => themedLayout({ brand: BRAND_NAME, company: COMPANY_NAME, ...opts })

async function translator(locale: string | null | undefined, namespace = 'Emails') {
  const l: Locale = isLocale(locale) ? locale : 'en'
  const messages = (await LOADERS[l]()).default
  return createTranslator({ locale: l, messages: messages as never, namespace: namespace as never }) as unknown as (
    key: string,
    values?: Record<string, string | number>,
  ) => string
}

function plain(heading: string, paragraphs: string[], cta?: { label: string; url: string }, footer?: string, code?: string): string {
  return [heading, '', ...paragraphs, ...(code ? ['', code] : []), ...(cta ? ['', `${cta.label}: ${cta.url}`] : []), ...(footer ? ['', '--', footer] : [])].join('\n')
}

export interface WelcomeVars {
  name: string
  useCases: string[]
}
export interface QuotaVars {
  name: string
  planName: string
  used: number
  limit: number
}

export interface TrialVars {
  name: string
  planName: string
  /** Days left (trial_started and trial_ending). */
  days?: number
  /** trial_started: no plan was chosen, so the default trial applied. */
  isDefault?: boolean
  /** trial_ending / trial_ended: what happens when the trial ends. */
  action?: 'fallback' | 'block'
  /** The plan they move to when it ends (name), for the fallback action. */
  fallbackPlan?: string
}

export type TemplateEmailKind = 'approved' | 'rejected' | 'paused' | 'disabled' | 'submit_failed' | 'submitted'

export interface TemplateStatusVars {
  name: string
  template: string
  status: TemplateEmailKind
  /** The number's name, when the workspace has several. */
  number?: string | null
  /** Why WhatsApp rejected it / why the submit failed. */
  reason?: string | null
}

export interface WhatsAppConnectedVars {
  name: string
  /** The connected number, as WhatsApp shows it; with its business name when known. */
  number: string
}

export interface FormCodeVars {
  code: string
  formName: string
  minutes: number
}

export interface PromiseDueVars {
  name: string
  contact: string
  what: string
  /** Already formatted in the reader's time zone. */
  when: string
  chatPath: string
}

export interface ChatUnseenVars {
  name: string
  /** Who wrote (the visitor). */
  contact: string
  preview: string
  /** Messages since the last email (1 on the first). */
  count: number
  chatPath: string
}

export interface AiHandoffVars {
  name: string
  contact: string
  /** HandoffReason: why the AI stopped (model, reply_cap, tool_approval, ungrounded, budget). */
  reason: string
  /** What the customer last asked, may be empty. */
  question: string
  chatPath: string
}

export interface AdsConnectedVars {
  name: string
  /** "Page → ad account", one per newly connected pair. */
  pairs: string[]
}

export interface ConfirmCodeVars {
  name: string
  code: string
  minutes: number
}

export interface EmailForwardConfirmVars {
  name: string
  /** The mailbox whose mail would be forwarded. */
  address: string
  url: string
}

export interface EmailMailboxReadyVars {
  name: string
  address: string
}

export type ChannelTemplateStatus = 'created' | 'review' | 'approved' | 'rejected'

/** An email or SMS template was saved or reviewed (WhatsApp templates use `template_status`). */
export interface ChannelTemplateVars {
  name: string
  template: string
  channel: 'email' | 'sms'
  status: ChannelTemplateStatus
  /** The reviewer's note when rejected. */
  reason?: string | null
}

export interface SendResultsVars {
  name: string
  campaign: string
  channel: 'whatsapp' | 'email' | 'sms'
  /** Nothing went out. */
  failedRun: boolean
  /** broadcasts.error_message: why the whole run stopped. */
  runError?: string | null
  counts: { total: number; sent: number; delivered: number; read?: number; replied?: number; opened?: number; clicked?: number; failed: number }
  /** skip_reason → people. */
  skipped: Record<string, number>
  failures: { reason: string; n: number }[]
  path: string
}

export interface EmailDomainReadyVars {
  name: string
  domain: string
}

export interface DomainStatusVars {
  name: string
  domain: string
  state: 'live' | 'waiting' | 'failed'
  /** What is still missing, when it is not live. */
  cause: 'txt' | 'cname' | 'nameservers' | 'certificate' | 'ours'
  target: string
  /** The nameservers we asked for, and the ones the domain has now. */
  nameservers: string
  current: string
}

export interface LeadDigestVars {
  name: string
  form: string
  /** The link's name, or its source / medium / campaign; empty for the plain link. */
  link: string
  count: number
  leads: string[]
  path: string
}

export interface PerformanceVars {
  name: string
  workspace: string
  period: 'weekly' | 'monthly'
  /** First and last instant of the period (ISO), shown as days in the workspace's time zone. */
  from: string
  to: string
  timeZone: string
  currency: string
  /** A note from the OgaDesk team, set in the admin console. */
  intro: string
  quiet: boolean
  sections: Section[]
  nextSteps: NextStep[]
  unsubscribeUrl: string
}

export async function renderEmail(
  kind: 'whatsapp_connected',
  locale: string | null | undefined,
  vars: WhatsAppConnectedVars,
): Promise<RenderedEmail>
export async function renderEmail(
  kind: 'ads_connected',
  locale: string | null | undefined,
  vars: AdsConnectedVars,
): Promise<RenderedEmail>
export async function renderEmail(
  kind: 'confirm_code',
  locale: string | null | undefined,
  vars: ConfirmCodeVars,
): Promise<RenderedEmail>
export async function renderEmail(
  kind: 'email_forward_confirm',
  locale: string | null | undefined,
  vars: EmailForwardConfirmVars,
): Promise<RenderedEmail>
export async function renderEmail(
  kind: 'email_mailbox_ready',
  locale: string | null | undefined,
  vars: EmailMailboxReadyVars,
): Promise<RenderedEmail>
export async function renderEmail(
  kind: 'email_domain_ready',
  locale: string | null | undefined,
  vars: EmailDomainReadyVars,
): Promise<RenderedEmail>
export async function renderEmail(
  kind: 'domain_status',
  locale: string | null | undefined,
  vars: DomainStatusVars,
): Promise<RenderedEmail>
export async function renderEmail(
  kind: 'lead_digest',
  locale: string | null | undefined,
  vars: LeadDigestVars,
): Promise<RenderedEmail>
export async function renderEmail(
  kind: 'promise_due',
  locale: string | null | undefined,
  vars: PromiseDueVars,
): Promise<RenderedEmail>
export async function renderEmail(
  kind: 'ai_handoff',
  locale: string | null | undefined,
  vars: AiHandoffVars,
): Promise<RenderedEmail>
export async function renderEmail(
  kind: 'chat_unseen',
  locale: string | null | undefined,
  vars: ChatUnseenVars,
): Promise<RenderedEmail>
export async function renderEmail(
  kind: 'channel_template',
  locale: string | null | undefined,
  vars: ChannelTemplateVars,
): Promise<RenderedEmail>
export async function renderEmail(
  kind: 'send_results',
  locale: string | null | undefined,
  vars: SendResultsVars,
): Promise<RenderedEmail>
export async function renderEmail(
  kind: 'template_status',
  locale: string | null | undefined,
  vars: TemplateStatusVars,
): Promise<RenderedEmail>
export async function renderEmail(
  kind: 'form_code',
  locale: string | null | undefined,
  vars: FormCodeVars,
): Promise<RenderedEmail>
export async function renderEmail(
  kind: 'trial_started' | 'trial_ending' | 'trial_ended',
  locale: string | null | undefined,
  vars: TrialVars,
): Promise<RenderedEmail>
export async function renderEmail(
  kind: 'welcome',
  locale: string | null | undefined,
  vars: WelcomeVars,
): Promise<RenderedEmail>
export async function renderEmail(
  kind: 'quota_80' | 'quota_100',
  locale: string | null | undefined,
  vars: QuotaVars,
): Promise<RenderedEmail>
export async function renderEmail(
  kind: 'performance_report',
  locale: string | null | undefined,
  vars: PerformanceVars,
): Promise<RenderedEmail>
export async function renderEmail(
  kind: EmailKind,
  locale: string | null | undefined,
  vars: PerformanceVars | WelcomeVars | QuotaVars | FormCodeVars | TrialVars | TemplateStatusVars | PromiseDueVars | AiHandoffVars | ChatUnseenVars | LeadDigestVars | WhatsAppConnectedVars | AdsConnectedVars | EmailDomainReadyVars | EmailMailboxReadyVars | EmailForwardConfirmVars | ConfirmCodeVars | ChannelTemplateVars | SendResultsVars,
): Promise<RenderedEmail> {
  const t = await translator(locale)

  // A form visitor asked for this code, so the footer must not say "you have an account".
  if (kind === 'form_code') {
    const v = vars as FormCodeVars
    const heading = t('formCode.heading')
    const paragraphs = [t('formCode.body', { form: v.formName }), t('formCode.expires', { minutes: v.minutes })]
    const footer = t('formCode.footer')
    return {
      subject: t('formCode.subject', { code: v.code }),
      html: layout({ heading, paragraphs, footer, code: v.code }),
      text: plain(heading, paragraphs, undefined, footer, v.code),
    }
  }

  if (kind === 'lead_digest') {
    const v = vars as LeadDigestVars
    const values = { name: v.name || t('fallbackName'), form: v.form, link: v.link || t('leadDigest.plainLink'), count: v.count }
    const heading = t('leadDigest.heading', values)
    const paragraphs = [t('leadDigest.body', { ...values, latest: v.leads.length })]
    const cta = { label: t('leadDigest.cta'), url: `${SITE_URL}${v.path}` }
    const footer = t('leadDigest.footer')
    return {
      subject: t('leadDigest.subject', values),
      html: layout({ heading, paragraphs, list: v.leads, cta, footer }),
      text: plain(heading, [...paragraphs, ...v.leads.map((l) => `- ${l}`)], cta, footer),
    }
  }

  if (kind === 'performance_report') return performanceReport(t, locale, vars as PerformanceVars)

  const footer = t('footer')
  const name = (vars as WelcomeVars | QuotaVars | TrialVars | TemplateStatusVars | PromiseDueVars | AiHandoffVars).name || t('fallbackName')

  if (kind === 'whatsapp_connected') {
    const values = { name, number: (vars as WhatsAppConnectedVars).number }
    const paragraphs = [t('whatsappConnected.body', values), t('whatsappConnected.advice')]
    const cta = { label: t('whatsappConnected.cta'), url: `${SITE_URL}/dashboard` }
    const heading = t('whatsappConnected.heading')
    return { subject: t('whatsappConnected.subject'), html: layout({ heading, paragraphs, cta, footer }), text: plain(heading, paragraphs, cta, footer) }
  }

  if (kind === 'confirm_code') {
    const v = vars as ConfirmCodeVars
    const values = { name: v.name || t('fallbackName'), minutes: v.minutes }
    const heading = t('confirmCode.heading')
    const paragraphs = [t('confirmCode.body', values), t('confirmCode.ignore')]
    return { subject: t('confirmCode.subject', { code: v.code }), html: layout({ heading, paragraphs, footer, code: v.code }), text: plain(heading, paragraphs, undefined, footer, v.code) }
  }

  if (kind === 'email_forward_confirm') {
    const v = vars as EmailForwardConfirmVars
    const values = { name: v.name || t('fallbackName'), address: v.address }
    const heading = t('emailForwardConfirm.heading')
    const paragraphs = [t('emailForwardConfirm.body', values), t('emailForwardConfirm.ignore')]
    const cta = { label: t('emailForwardConfirm.cta'), url: v.url }
    return { subject: t('emailForwardConfirm.subject', values), html: layout({ heading, paragraphs, cta, footer }), text: plain(heading, paragraphs, cta, footer) }
  }

  if (kind === 'email_mailbox_ready') {
    const values = { name, address: (vars as EmailMailboxReadyVars).address }
    const heading = t('emailMailboxReady.heading')
    const paragraphs = [t('emailMailboxReady.body', values), t('emailMailboxReady.next')]
    const cta = { label: t('emailMailboxReady.cta'), url: `${SITE_URL}/inbox` }
    return { subject: t('emailMailboxReady.subject', values), html: layout({ heading, paragraphs, cta, footer }), text: plain(heading, paragraphs, cta, footer) }
  }

  if (kind === 'email_domain_ready') {
    const values = { name, domain: (vars as EmailDomainReadyVars).domain }
    const heading = t('emailDomainReady.heading')
    const paragraphs = [t('emailDomainReady.body', values), t('emailDomainReady.next')]
    const cta = { label: t('emailDomainReady.cta'), url: `${SITE_URL}/settings?tab=email` }
    return { subject: t('emailDomainReady.subject', values), html: layout({ heading, paragraphs, cta, footer }), text: plain(heading, paragraphs, cta, footer) }
  }

  if (kind === 'domain_status') {
    const v = vars as DomainStatusVars
    const values = { name, domain: v.domain, target: v.target, nameservers: v.nameservers, current: v.current }
    const heading = t(`domainStatus.${v.state}.heading`, values)
    const paragraphs = [t(`domainStatus.${v.state}.body`, values)]
    if (v.state !== 'live') {
      paragraphs.push(t(`domainStatus.fix.${v.cause}`, values))
      if (v.current) paragraphs.push(t('domainStatus.fix.current', values))
    }
    const cta = { label: t(`domainStatus.${v.state}.cta`), url: `${SITE_URL}${v.state === 'live' ? '/forms' : '/settings?tab=domains'}` }
    return { subject: t(`domainStatus.${v.state}.subject`, values), html: layout({ heading, paragraphs, cta, footer }), text: plain(heading, paragraphs, cta, footer) }
  }

  if (kind === 'ads_connected') {
    const { pairs } = vars as AdsConnectedVars
    const heading = t('adsConnected.heading')
    const paragraphs = [t('adsConnected.body', { name, count: pairs.length })]
    const cta = { label: t('adsConnected.cta'), url: `${SITE_URL}/integrations/meta_ads` }
    return {
      subject: t('adsConnected.subject'),
      html: layout({ heading, paragraphs, list: pairs, cta, footer }),
      text: plain(heading, [...paragraphs, ...pairs.map((p) => `- ${p}`)], cta, footer),
    }
  }

  if (kind === 'promise_due') {
    const v = vars as PromiseDueVars
    const values = { name, contact: v.contact, what: v.what, when: v.when }
    const paragraphs = [t('promiseDue.body', values), t('promiseDue.advice')]
    const cta = { label: t('promiseDue.cta'), url: `${SITE_URL}${v.chatPath}` }
    const heading = t('promiseDue.heading', values)
    return { subject: t('promiseDue.subject', values), html: layout({ heading, paragraphs, cta, footer }), text: plain(heading, paragraphs, cta, footer) }
  }

  if (kind === 'ai_handoff') {
    const v = vars as AiHandoffVars
    const values = { name, contact: v.contact, question: v.question }
    const paragraphs = [t('aiHandoff.body', values), t(`aiHandoff.reason.${v.reason}`)]
    if (v.question) paragraphs.push(t('aiHandoff.question', values))
    const cta = { label: t('aiHandoff.cta'), url: `${SITE_URL}${v.chatPath}` }
    const heading = t('aiHandoff.heading', values)
    return { subject: t('aiHandoff.subject', values), html: layout({ heading, paragraphs, cta, footer }), text: plain(heading, paragraphs, cta, footer) }
  }

  if (kind === 'chat_unseen') {
    const v = vars as ChatUnseenVars
    const values = { name, contact: v.contact || t('chatUnseen.someone'), preview: v.preview, count: v.count }
    const paragraphs = [t('chatUnseen.body', values), t('chatUnseen.preview', values), t('chatUnseen.advice')]
    const cta = { label: t('chatUnseen.cta'), url: `${SITE_URL}${v.chatPath}` }
    const heading = t('chatUnseen.heading', values)
    return { subject: t('chatUnseen.subject', values), html: layout({ heading, paragraphs, cta, footer }), text: plain(heading, paragraphs, cta, footer) }
  }

  if (kind === 'channel_template') {
    const v = vars as ChannelTemplateVars
    const values = { name, template: v.template, channel: v.channel }
    const key = `channelTemplate.${v.status}`
    const paragraphs = [t(`${key}.body`, values)]
    if (v.reason) paragraphs.push(t('templateStatus.reason', { reason: v.reason }))
    paragraphs.push(t(`${key}.advice`, values))
    const cta = { label: t('templateStatus.cta'), url: `${SITE_URL}/message-templates` }
    const heading = t(`${key}.subject`, values)
    return { subject: heading, html: layout({ heading, paragraphs, cta, footer }), text: plain(heading, paragraphs, cta, footer) }
  }

  if (kind === 'send_results') {
    const v = vars as SendResultsVars
    const values = { name, campaign: v.campaign }
    const heading = t(v.failedRun ? 'sendResults.failedSubject' : 'sendResults.subject', values)
    const paragraphs = [t(v.failedRun ? 'sendResults.failedBody' : 'sendResults.body', values)]
    if (v.runError) {
      // The same words the broadcast's page uses for why a run stopped.
      const ts = await translator(locale, 'Broadcasts.schedule')
      const known: Record<string, string> = { missed: 'reasonMissed', no_contacts: 'reasonNoContacts', feature_off: 'reasonFeature' }
      const reason = parsePlanLimit(v.runError) ? ts('reasonLimit') : known[v.runError] ? ts(known[v.runError]) : v.runError
      paragraphs.push(t('templateStatus.reason', { reason }))
    }
    const skips = await translator(locale, 'EmailCampaigns')
    const list = [
      ...Object.entries(v.counts).map(([k, n]) => t(`sendResults.counts.${k}`, { count: n })),
      ...Object.entries(v.skipped).map(([reason, n]) => t('sendResults.skipped', { reason: skips(skipKey(reason, v.channel === 'sms')), count: n })),
      ...v.failures.map((f) => t('sendResults.failure', { reason: f.reason, count: f.n })),
    ]
    paragraphs.push(t('sendResults.soFar'))
    const cta = { label: t('sendResults.cta'), url: `${SITE_URL}${v.path}` }
    return { subject: heading, html: layout({ heading, paragraphs, list, cta, footer }), text: plain(heading, [...paragraphs, '', ...list], cta, footer) }
  }

  if (kind === 'template_status') {
    const v = vars as TemplateStatusVars
    const values = { name, template: v.template, number: v.number ?? '' }
    const key = `templateStatus.${v.status}`
    const paragraphs = [t(`${key}.body`, values)]
    if (v.number) paragraphs.push(t('templateStatus.number', values))
    if (v.reason) paragraphs.push(t('templateStatus.reason', { reason: v.reason }))
    paragraphs.push(t(`${key}.advice`, values))
    const cta = { label: t('templateStatus.cta'), url: `${SITE_URL}/message-templates` }
    const heading = t(`${key}.subject`, values)
    return { subject: heading, html: layout({ heading, paragraphs, cta, footer }), text: plain(heading, paragraphs, cta, footer) }
  }

  if (kind === 'trial_started') {
    const v = vars as TrialVars
    const values = { name, plan: v.planName, days: v.days ?? 0 }
    const paragraphs = [t(v.isDefault ? 'trialStarted.bodyDefault' : 'trialStarted.body', values), t(v.action === 'block' ? 'trialStarted.adviceBlocked' : 'trialStarted.advice', values)]
    const cta = { label: t('trialStarted.cta'), url: `${SITE_URL}/dashboard` }
    const heading = t('trialStarted.heading', values)
    return { subject: t('trialStarted.subject', values), html: layout({ heading, paragraphs, cta, footer }), text: plain(heading, paragraphs, cta, footer) }
  }

  if (kind === 'trial_ending' || kind === 'trial_ended') {
    const v = vars as TrialVars
    const key = kind === 'trial_ending' ? 'trialEnding' : 'trialEnded'
    const values = { name, plan: v.planName, days: v.days ?? 0, fallback: v.fallbackPlan ?? '' }
    // Wording follows what the admin chose for the end of a trial: block until they pay, or move to another plan.
    const variant = v.action === 'block' ? 'Blocked' : v.fallbackPlan ? 'Moved' : ''
    const paragraphs = [t(variant && kind === 'trial_ended' ? `${key}.body${variant}` : `${key}.body`, values), t(variant ? `${key}.advice${variant}` : `${key}.advice`, values)]
    const cta = { label: t(`${key}.cta`), url: `${SITE_URL}/settings?tab=billing` }
    const heading = t(`${key}.heading`, values)
    return { subject: t(`${key}.subject`, values), html: layout({ heading, paragraphs, cta, footer }), text: plain(heading, paragraphs, cta, footer) }
  }

  if (kind === 'welcome') {
    const v = vars as WelcomeVars
    // The first picked use case decides the call to action; the rest are listed.
    const order = ['developer', 'support', 'sales', 'marketing'].filter((u) => v.useCases.includes(u))
    const primary = order[0] ?? 'support'
    const urls: Record<string, string> = {
      developer: `${SITE_URL}/docs`,
      support: `${SITE_URL}/settings?tab=whatsapp`,
      sales: `${SITE_URL}/pipelines`,
      marketing: `${SITE_URL}/broadcasts`,
    }
    const paragraphs = [t('welcome.intro'), ...(order.length ? order : [primary]).map((u) => `${t(`welcome.${u}.title`)}: ${t(`welcome.${u}.body`)}`), t('welcome.help')]
    const cta = { label: t(`welcome.${primary}.cta`), url: urls[primary] }
    const heading = t('welcome.heading', { name })
    return { subject: t('welcome.subject'), html: layout({ heading, paragraphs, cta, footer }), text: plain(heading, paragraphs, cta, footer) }
  }

  const v = vars as QuotaVars
  const level = kind === 'quota_100' ? '100' : '80'
  const values = { name, plan: v.planName, used: v.used.toLocaleString('en-US'), limit: v.limit.toLocaleString('en-US') }
  const paragraphs = [t(`quota${level}.body`, values), t(`quota${level}.advice`)]
  const cta = { label: t(`quota${level}.cta`), url: `${SITE_URL}/settings?tab=billing` }
  const heading = t(`quota${level}.heading`)
  return { subject: t(`quota${level}.subject`), html: layout({ heading, paragraphs, cta, footer }), text: plain(heading, paragraphs, cta, footer) }
}

type Translate = Awaited<ReturnType<typeof translator>>

function performanceReport(t: Translate, locale: string | null | undefined, v: PerformanceVars): RenderedEmail {
  const l = isLocale(locale) ? locale : 'en'
  const number = new Intl.NumberFormat(l, { maximumFractionDigits: 1 })
  const format = (line: Line, n: number) => {
    if (line.format === 'minutes') return t('performance.minutes', { count: number.format(n) })
    if (line.format === 'percent') return `${number.format(n)}%`
    if (line.format !== 'money') return number.format(n)
    try {
      return new Intl.NumberFormat(l, { style: 'currency', currency: v.currency, maximumFractionDigits: 0 }).format(n)
    } catch {
      return `${v.currency} ${number.format(n)}`
    }
  }
  /** The change from the period before; nothing when it is the same. */
  const change = (line: Line) => {
    if (line.previous === undefined || line.value === line.previous) return undefined
    return `${line.value > line.previous ? '▲' : '▼'} ${format(line, Math.round(Math.abs(line.value - line.previous) * 10) / 10)}`
  }
  const day = new Intl.DateTimeFormat(l, { day: 'numeric', month: 'short', timeZone: v.timeZone })
  const values = { name: v.name || t('fallbackName'), workspace: v.workspace, from: day.format(new Date(v.from)), to: day.format(new Date(v.to)) }

  const subject = t(`performance.${v.period}.subject`, values)
  const heading = t(`performance.${v.period}.heading`, values)
  const paragraphs = [
    ...(v.intro.trim() ? [v.intro.trim()] : []),
    t(v.quiet ? 'performance.quiet' : 'performance.summary', values),
  ]
  const sections = [
    ...v.sections.map((s) => ({
      title: t(`performance.sections.${s.id}`),
      rows: s.lines.map((line) => ({ label: t(`performance.rows.${line.key}`, { name: line.name ?? '' }), value: format(line, line.value), note: change(line) })),
    })),
    ...(v.nextSteps.length
      ? [{ title: t('performance.next'), rows: v.nextSteps.map((step) => ({ label: t(`performance.steps.${step}`), url: `${SITE_URL}${STEP_PATHS[step]}` })) }]
      : []),
  ]
  const cta = { label: t('performance.cta'), url: `${SITE_URL}/dashboard` }
  const footer = t('performance.footer', values)
  const unsubscribe = { label: t('performance.unsubscribe'), url: v.unsubscribeUrl }
  const lines = sections.flatMap((s) => ['', s.title, ...s.rows.map((r: { label: string; value?: string; note?: string; url?: string }) => `- ${r.label}${r.value === undefined ? '' : `: ${r.value}`}${r.note ? ` (${r.note})` : ''}${r.url ? ` ${r.url}` : ''}`)])
  return {
    subject,
    html: layout({ heading, paragraphs, sections, cta, footer, unsubscribe }),
    text: plain(heading, [...paragraphs, ...lines], cta, `${footer}\n${unsubscribe.label}: ${unsubscribe.url}`),
  }
}
