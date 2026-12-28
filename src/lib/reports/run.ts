import type { SupabaseClient } from '@supabase/supabase-js'

import { getEntitlements } from '@/lib/billing/entitlements'
import { DEFAULT_ON_FEATURES, type FeatureKey } from '@/lib/billing/plans'
import { channelState } from '@/lib/channels/access'
import { isEmailEnabled } from '@/lib/crm/registry'
import { sendPlatformEmail } from '@/lib/email/platform'
import { person, queue, sender } from '@/lib/email/queue'
import { renderEmail } from '@/lib/email/render'
import { wants } from '@/lib/notifications/prefs'
import { SITE_URL } from '@/lib/seo'

import { buildSections, isQuiet, nextSteps, type ReportData, type Workspace } from './content'
import { dueReports, monthlyPeriod, weeklyPeriod, type ReportPeriod, type ReportSettings } from './schedule'
import { reportToken } from './unsubscribe'

/** One cron run stops here; the next one carries on. */
const MAX_PER_RUN = 30
const TIME_BUDGET_MS = 40_000
const PAGE = 500

export interface ReportRun {
  sent: number
  failed: number
  test?: 'sent' | 'failed'
}

interface Loaded {
  name: string
  currency: string
  timeZone: string
  workspace: Workspace
  data: ReportData
}

async function load(db: SupabaseClient, accountId: string, period: ReportPeriod): Promise<Loaded> {
  const [{ data: account, error: accountError }, { data: figures, error }, channels, { features }] = await Promise.all([
    db.from('accounts').select('name, default_currency, timezone, use_cases').eq('id', accountId).maybeSingle(),
    db.rpc('performance_report', { p_account: accountId, p_previous: period.previous.toISOString(), p_from: period.from.toISOString(), p_to: period.to.toISOString() }),
    channelState(db, accountId),
    getEntitlements(db, accountId),
  ])
  if (accountError || !account) throw new Error(`Could not read the workspace: ${accountError?.message ?? 'not found'}`)
  if (error || !figures) throw new Error(`Could not read the figures: ${error?.message ?? 'no answer'}`)
  const a = account as { name: string; default_currency: string | null; timezone: string | null; use_cases: string[] | null }
  return {
    name: a.name,
    currency: a.default_currency ?? 'USD',
    timeZone: a.timezone ?? 'UTC',
    workspace: {
      useCases: a.use_cases ?? [],
      channels: channels.visible,
      has: (f) => features[f as FeatureKey] ?? DEFAULT_ON_FEATURES.includes(f as FeatureKey),
    },
    data: figures as ReportData,
  }
}

function render(loaded: Loaded, settings: ReportSettings, period: ReportPeriod, who: { name: string; locale: string | null }, unsubscribeUrl: string) {
  const { data, workspace } = loaded
  const quiet = isQuiet(data.current)
  return renderEmail('performance_report', who.locale, {
    name: who.name,
    workspace: loaded.name,
    period: period.kind,
    from: period.from.toISOString(),
    // The last moment inside the period, so the range reads "1 May to 31 May".
    to: new Date(period.to.getTime() - 1).toISOString(),
    timeZone: loaded.timeZone,
    currency: loaded.currency,
    intro: settings.intro,
    quiet,
    // A quiet period has only zeros to show: it is a reminder instead.
    sections: quiet ? [] : buildSections(data, workspace, period.kind === 'weekly' ? settings.weekly_sections : settings.monthly_sections),
    nextSteps: quiet || (period.kind === 'weekly' ? settings.weekly_sections : settings.monthly_sections).includes('next') ? nextSteps(data, workspace) : [],
    unsubscribeUrl,
  })
}

/** The workspace's owner and admins who have not switched the reports off. Temporary support access is not a member. */
async function recipients(db: SupabaseClient, accountId: string) {
  const { data, error } = await db.from('account_members').select('user_id').eq('account_id', accountId).in('account_role', ['owner', 'admin']).is('support_session_id', null)
  if (error) throw new Error(`Could not read the members: ${error.message}`)
  const ids = ((data ?? []) as { user_id: string }[]).map((m) => m.user_id)
  const { data: profiles } = await db.from('profiles').select('user_id, notification_prefs').in('user_id', ids)
  const off = new Set(((profiles ?? []) as { user_id: string; notification_prefs: unknown }[]).filter((p) => !wants(p.notification_prefs, 'performance_report', 'email')).map((p) => p.user_id))
  return ids.filter((id) => !off.has(id))
}

async function sendReport(db: SupabaseClient, settings: ReportSettings, accountId: string, period: ReportPeriod, from: { email: string; name?: string }): Promise<number> {
  const ids = await recipients(db, accountId)
  if (!ids.length) return 0
  const loaded = await load(db, accountId, period)
  let queued = 0
  for (const userId of ids) {
    const who = await person(db, userId)
    if (!who) continue
    const url = `${SITE_URL}/api/reports/unsubscribe/${reportToken(userId)}`
    const mail = await render(loaded, settings, period, who, url)
    const ok = await queue(
      db,
      {
        to: { email: who.email, name: who.name || undefined }, from, subject: mail.subject, html: mail.html, text: mail.text, tags: ['performance_report'],
        headers: { 'List-Unsubscribe': `<${url}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
      },
      `once:email_report:${accountId}:${period.kind}:${period.periodEnd}:${userId}`,
      { userId, accountId },
    )
    if (ok) queued += 1
  }
  return queued
}

/** "Send me a test" from the admin console: sent straight away to the address given, and never recorded as a send. */
async function sendTest(db: SupabaseClient, settings: ReportSettings, now: Date): Promise<'sent' | 'failed'> {
  let problem: string | null = null
  try {
    if (!settings.test_account_id || !settings.test_email) throw new Error('Choose a workspace and an address.')
    const { data } = await db.from('accounts').select('timezone').eq('id', settings.test_account_id).maybeSingle()
    const zone = (data as { timezone?: string } | null)?.timezone ?? 'UTC'
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(now)
    const period = settings.test_kind === 'monthly' ? monthlyPeriod(today, zone) : weeklyPeriod(today, settings.weekly_days, zone)
    const loaded = await load(db, settings.test_account_id, period)
    // The link is a placeholder: a test must not be able to switch anyone's reports off.
    const mail = await render(loaded, settings, period, { name: '', locale: null }, `${SITE_URL}/settings?tab=profile`)
    const result = await sendPlatformEmail({ to: { email: settings.test_email }, subject: `[Test] ${mail.subject}`, html: mail.html, text: mail.text, tags: ['performance_report_test'] })
    if (!result.ok) throw new Error(result.error)
  } catch (err) {
    problem = err instanceof Error ? err.message : 'The test could not be sent.'
  }
  await db.rpc('report_test_done', { p_requested_at: settings.test_requested_at, p_error: problem })
  return problem ? 'failed' : 'sent'
}

/** Sends what is due now. Safe to run every few minutes: each workspace and period is claimed once. */
export async function runPerformanceReports(db: SupabaseClient, now: Date = new Date()): Promise<ReportRun> {
  const run: ReportRun = { sent: 0, failed: 0 }
  const { data, error } = await db.rpc('report_settings')
  if (error) throw new Error(`Could not read the report settings: ${error.message}`)
  const settings = data as ReportSettings | null
  if (!settings) return run
  if (settings.test_requested_at) run.test = await sendTest(db, settings, now)
  if (!settings.weekly_enabled && !settings.monthly_enabled) return run
  const from = await sender()
  if (!from || !(await isEmailEnabled())) return run

  const started = Date.now()
  let after: string | null = null
  let handled = 0
  for (;;) {
    const page: { data: unknown; error: { message: string } | null } = await db.rpc('report_accounts', { p_after: after, p_limit: PAGE })
    if (page.error) throw new Error(`Could not list the workspaces: ${page.error.message}`)
    const accounts = (page.data ?? []) as { id: string; timezone: string | null }[]
    const due = accounts.flatMap((a) => dueReports(settings, a.timezone ?? 'UTC', now).map((period) => ({ id: a.id, period })))
    const done = new Set<string>()
    for (let i = 0; i < due.length; i += 100) {
      const slice = due.slice(i, i + 100)
      const { data: rows, error: readError } = await db.from('report_sends').select('account_id, kind, period_end')
        .in('account_id', slice.map((d) => d.id)).in('period_end', [...new Set(slice.map((d) => d.period.periodEnd))])
      if (readError) throw new Error(`Could not read what was sent: ${readError.message}`)
      for (const r of (rows ?? []) as { account_id: string; kind: string; period_end: string }[]) done.add(`${r.account_id}:${r.kind}:${r.period_end}`)
    }
    for (const { id, period } of due) {
      if (done.has(`${id}:${period.kind}:${period.periodEnd}`)) continue
      if (handled >= MAX_PER_RUN || Date.now() - started > TIME_BUDGET_MS) return run
      const key = { account_id: id, kind: period.kind, period_end: period.periodEnd }
      // The claim: a second run at the same moment gets a duplicate-key error and leaves it.
      const claim = await db.from('report_sends').insert(key)
      if (claim.error) continue
      handled += 1
      let outcome: { recipients?: number; error?: string }
      try {
        outcome = { recipients: await sendReport(db, settings, id, period, from) }
        run.sent += 1
      } catch (err) {
        outcome = { error: (err instanceof Error ? err.message : 'failed').slice(0, 300) }
        run.failed += 1
        console.error(`[reports] ${id} ${period.kind}:`, outcome.error)
      }
      await db.from('report_sends').update(outcome).match(key)
    }
    if (accounts.length < PAGE) return run
    after = accounts[accounts.length - 1]!.id
  }
}
