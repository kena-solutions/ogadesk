// Turns a 'notify' job from crm_outbox (queued by the triggers of migration 220) into the emails it stands for. The row
// is read again here, so the email says what is true now. A database error throws, and the outbox tries again.

import type { SupabaseClient } from '@supabase/supabase-js'
import { BRAND_NAME, COMPANY_NAME } from '@/lib/brand'
import { isEmailEnabled } from '@/lib/crm/registry'
import { topFailures } from '@/lib/campaigns/failures'
import { DEFAULT_FOOTER, layout } from './layout'
import { ownerUserId, person, queue, sender } from './queue'
import { renderEmail, type ChannelTemplateStatus, type SendResultsVars } from './render'

export const ADMIN_REVIEW_URL = 'https://admin.ogadesk.com/dashboard/email-templates'

type From = NonNullable<Awaited<ReturnType<typeof sender>>>
type Job =
  | { type: 'template_created' | 'template_review' | 'template_decided'; channel: 'email' | 'sms'; id: string }
  | { type: 'send_results'; source: 'broadcast' | 'campaign'; id: string; finishedAt: string }

interface TemplateRow {
  id: string
  account_id: string
  name: string
  status: 'ready' | 'review' | 'blocked'
  issues: string[] | null
  review_note: string | null
  reviewed_at: string | null
  updated_at: string
}

function must<T>(result: { data: T; error: { message: string } | null }): T {
  if (result.error) throw new Error(`notify: ${result.error.message}`)
  return result.data
}

/** Queues what the job calls for. False when there is nothing (left) to say. */
export async function sendNotice(db: SupabaseClient, payload: Record<string, unknown>): Promise<boolean> {
  const job = payload as unknown as Job
  const from = await sender()
  if (!(await isEmailEnabled()) || !from) return false
  return job.type === 'send_results' ? sendResults(db, from, job) : sendTemplateNotice(db, from, job)
}

async function sendTemplateNotice(db: SupabaseClient, from: From, job: Exclude<Job, { type: 'send_results' }>): Promise<boolean> {
  const table = job.channel === 'sms' ? 'sms_templates' : 'email_templates'
  const row = must(await db.from(table).select('id, account_id, name, status, issues, review_note, reviewed_at, updated_at').eq('id', job.id).maybeSingle()) as TemplateRow | null
  if (!row) return false

  if (job.type === 'template_decided') {
    if (!row.reviewed_at || row.status === 'review') return false
    const status = row.status === 'ready' ? 'approved' : 'rejected'
    return emailTemplateOwner(db, from, job.channel, row, status, `${row.id}:${row.reviewed_at}`)
  }

  // Decided before we got here: the decision's own email covers it.
  if (row.reviewed_at) return false
  const alerted = row.status === 'review' ? await alertPlatform(db, from, job.channel, row) : false
  if (job.type === 'template_review' || row.status === 'blocked') return alerted
  const told = await emailTemplateOwner(db, from, job.channel, row, row.status === 'review' ? 'review' : 'created', row.id)
  return alerted || told
}

async function emailTemplateOwner(db: SupabaseClient, from: From, channel: 'email' | 'sms', row: TemplateRow, status: ChannelTemplateStatus, once: string): Promise<boolean> {
  const userId = await ownerUserId(db, row.account_id)
  const who = userId ? await person(db, userId) : null
  if (!userId || !who) return false
  const rendered = await renderEmail('channel_template', who.locale, {
    name: who.name,
    template: row.name,
    channel,
    status,
    reason: status === 'rejected' ? row.review_note : null,
  })
  return queue(
    db,
    { to: { email: who.email, name: who.name || undefined }, from, subject: rendered.subject, html: rendered.html, text: rendered.text, tags: ['channel_template'] },
    `once:email_channel_template:${status}:${once}:${userId}`,
    { userId, accountId: row.account_id },
  )
}

/** To OgaDesk itself (the addresses set in the admin console), in English. */
async function alertPlatform(db: SupabaseClient, from: From, channel: 'email' | 'sms', row: TemplateRow): Promise<boolean> {
  const to = (must(await db.rpc('platform_alert_emails')) as string[] | null) ?? []
  if (to.length === 0) return false
  const account = must(await db.from('accounts').select('name').eq('id', row.account_id).maybeSingle()) as { name: string } | null
  const kind = channel === 'sms' ? 'SMS' : 'email'
  const heading = `Template waiting for review: ${row.name}`
  const paragraphs = [`${account?.name ?? 'A business'} has an ${kind} template that the automatic check would not pass on its own.`]
  const list = row.issues ?? []
  const cta = { label: 'Review it', url: ADMIN_REVIEW_URL }
  const html = layout({ brand: BRAND_NAME, company: COMPANY_NAME, heading, paragraphs, list, cta, footer: DEFAULT_FOOTER })
  const text = [heading, '', ...paragraphs, ...list.map((l) => `- ${l}`), '', `${cta.label}: ${cta.url}`].join('\n')
  let queued = false
  for (const email of to) {
    const ok = await queue(db, { to: { email }, from, subject: heading, html, text, tags: ['platform_review'] }, `once:email_platform_review:${row.id}:${row.updated_at}:${email}`, {})
    queued ||= ok
  }
  return queued
}

type Results = Omit<SendResultsVars, 'name'> & { accountId: string; senderId: string | null }

async function broadcastResults(db: SupabaseClient, id: string): Promise<Results | null> {
  const b = must(await db.from('broadcasts').select('account_id, user_id, name, status, error_message, total_recipients, sent_count, delivered_count, read_count, replied_count, failed_count').eq('id', id).maybeSingle()) as {
    account_id: string; user_id: string | null; name: string; status: string; error_message: string | null
    total_recipients: number; sent_count: number; delivered_count: number; read_count: number; replied_count: number; failed_count: number
  } | null
  if (!b || (b.status !== 'sent' && b.status !== 'failed')) return null
  const failed = must(await db.from('broadcast_recipients').select('error_message').eq('broadcast_id', id).eq('status', 'failed').limit(10_000)) as { error_message: string | null }[] | null
  return {
    accountId: b.account_id,
    senderId: b.user_id,
    campaign: b.name,
    channel: 'whatsapp',
    failedRun: b.status === 'failed',
    runError: b.error_message,
    counts: { total: b.total_recipients, sent: b.sent_count, delivered: b.delivered_count, read: b.read_count, replied: b.replied_count, failed: b.failed_count },
    skipped: {},
    failures: topFailures((failed ?? []).map((r) => r.error_message), 5),
    path: `/broadcasts/${id}`,
  }
}

async function campaignResults(db: SupabaseClient, id: string): Promise<Results | null> {
  const c = must(await db.from('campaigns').select('account_id, created_by, name, channel, status, total_recipients').eq('id', id).maybeSingle()) as {
    account_id: string; created_by: string | null; name: string; channel: 'email' | 'sms'; status: string; total_recipients: number
  } | null
  if (!c || (c.status !== 'sent' && c.status !== 'failed')) return null
  const stats = must(await db.rpc('campaign_stats', { p_account: c.account_id, p_campaign: id })) as {
    recipients?: Record<string, number>; skipped?: Record<string, number>; events?: Record<string, number>
  } | null
  const by = stats?.recipients ?? {}
  const failed = must(await db.from('campaign_recipients').select('error').eq('campaign_id', id).eq('account_id', c.account_id).eq('status', 'failed').limit(10_000)) as { error: string | null }[] | null
  return {
    accountId: c.account_id,
    senderId: c.created_by,
    campaign: c.name,
    channel: c.channel,
    failedRun: c.status === 'failed',
    runError: null,
    counts: {
      total: c.total_recipients,
      sent: (by.sent ?? 0) + (by.delivered ?? 0),
      delivered: by.delivered ?? 0,
      // Opens and clicks are tracked for email; a text has neither an open nor, without a link, a click.
      ...(c.channel === 'email' ? { opened: stats?.events?.open ?? 0 } : {}),
      ...(stats?.events?.click || c.channel === 'email' ? { clicked: stats?.events?.click ?? 0 } : {}),
      failed: by.failed ?? 0,
    },
    skipped: stats?.skipped ?? {},
    failures: topFailures((failed ?? []).map((r) => r.error), 5),
    path: `/broadcasts/${c.channel}/${id}`,
  }
}

/** The breakdown, to the workspace owner and to whoever sent it (once when that is the same person). */
async function sendResults(db: SupabaseClient, from: From, job: Extract<Job, { type: 'send_results' }>): Promise<boolean> {
  const results = job.source === 'broadcast' ? await broadcastResults(db, job.id) : await campaignResults(db, job.id)
  if (!results) return false
  const { accountId, senderId, ...vars } = results
  const ids = new Set<string>()
  const owner = await ownerUserId(db, accountId)
  if (owner) ids.add(owner)
  if (senderId && senderId !== owner) {
    // Someone who has since left the workspace gets nothing about it.
    const member = must(await db.from('account_members').select('user_id').eq('account_id', accountId).eq('user_id', senderId).maybeSingle())
    if (member) ids.add(senderId)
  }
  let queued = false
  for (const userId of ids) {
    const who = await person(db, userId)
    if (!who) continue
    const rendered = await renderEmail('send_results', who.locale, { name: who.name, ...vars })
    const ok = await queue(
      db,
      { to: { email: who.email, name: who.name || undefined }, from, subject: rendered.subject, html: rendered.html, text: rendered.text, tags: ['send_results'] },
      `once:email_send_results:${job.id}:${job.finishedAt}:${userId}`,
      { userId, accountId },
    )
    queued ||= ok
  }
  return queued
}
