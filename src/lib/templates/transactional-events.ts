import type { SupabaseClient } from '@supabase/supabase-js'

import type { CampaignEvent } from '@/lib/channels/email/campaign-events'
import type { SmsReport } from '@/lib/channels/sms/reports'
import { dispatchWebhookEvent } from '@/lib/webhooks/deliver'

// Delivery reports for emails and texts sent through the API. The send keeps the provider's message id in
// transactional_sends; a report with that id is passed on to the workspace's webhooks as message.status_updated,
// with `message_id` = the id the API returned. A report is passed on once (transactional_events), and it marks the
// send as delivered or failed for the dashboard card.

const KEEP_DAYS = 90 // the longest period on the dashboard card

/** Remembers a send so its reports can be matched. Never throws: the message has already gone. Returns its id. */
export async function recordTransactionalSend(db: SupabaseClient, send: { accountId: string; channel: 'email' | 'sms'; providerId: string | null; recipient: string; templateId: string }): Promise<string | null> {
  try {
    if (!send.providerId) return null
    const { data } = await db.from('transactional_sends')
      .insert({ account_id: send.accountId, channel: send.channel, provider_id: send.providerId, recipient: send.recipient, template_id: send.templateId })
      .select('id').single()
    // Tidy up now and then rather than on every send.
    if (Math.random() < 0.02) await db.from('transactional_sends').delete().lt('created_at', new Date(Date.now() - KEEP_DAYS * 86_400_000).toISOString())
    return (data as { id: string } | null)?.id ?? null
  } catch (err) {
    console.error('[transactional] could not record a send:', err instanceof Error ? err.message : err)
    return null
  }
}

interface SendRow { id: string; account_id: string; channel: string; recipient: string; template_id: string | null }

async function sendsByProvider(db: SupabaseClient, channel: 'email' | 'sms', providerIds: string[]): Promise<Map<string, SendRow>> {
  const { data } = await db.from('transactional_sends').select('id, account_id, channel, recipient, template_id, provider_id').eq('channel', channel).in('provider_id', providerIds)
  return new Map(((data ?? []) as (SendRow & { provider_id: string })[]).map((r) => [r.provider_id, r]))
}

/** A late "delivered" never overwrites a failure. */
async function setStatus(db: SupabaseClient, sendId: string, status: 'delivered' | 'failed') {
  const update = db.from('transactional_sends').update({ status }).eq('id', sendId)
  const { error } = await (status === 'delivered' ? update.eq('status', 'sent') : update)
  if (error) console.error('[transactional] could not update a send:', error.message)
}

/** True the first time this report is seen. */
async function firstTime(db: SupabaseClient, eventId: string, sendId: string): Promise<boolean> {
  const { error } = await db.from('transactional_events').insert({ event_id: eventId, send_id: sendId })
  return !error
}

async function announce(db: SupabaseClient, s: SendRow, status: string, timestamp: string, error: { title: string; details: string | null } | null) {
  await dispatchWebhookEvent(db, s.account_id, 'message.status_updated', {
    channel: s.channel, message_id: s.id, template_id: s.template_id, to: s.recipient, status, timestamp, error,
  })
}

/** A text's delivery report, when it belongs to an API send. True when it did. */
export async function applyTransactionalSmsReport(db: SupabaseClient, report: SmsReport, failureText: string): Promise<boolean> {
  const status = report.status.toLowerCase()
  const delivered = status === 'success' || status === 'delivered'
  const failed = status === 'failed' || status === 'rejected' || status === 'expired'
  if (!delivered && !failed) return false
  const send = (await sendsByProvider(db, 'sms', [report.id])).get(report.id)
  if (!send) return false
  await setStatus(db, send.id, delivered ? 'delivered' : 'failed')
  if (!(await firstTime(db, `sms:${report.id}:${status}`, send.id))) return true
  const reason = delivered ? null : failureText
  await announce(db, send, delivered ? 'delivered' : 'failed', report.deliveryTime ?? new Date().toISOString(), reason ? { title: reason, details: report.failureReason } : null)
  return true
}

/** Whether a text's report is for an API send (for the admin's list of reports). */
export async function isTransactionalSms(db: SupabaseClient, providerId: string): Promise<boolean> {
  const { data } = await db.from('transactional_sends').select('id').eq('channel', 'sms').eq('provider_id', providerId).limit(1).maybeSingle()
  return Boolean(data)
}

const STATUS: Record<string, string> = { delivered: 'delivered', bounce: 'bounced', dropped: 'failed', spamreport: 'complained' }

/** The email reports (the ones not about a campaign) that belong to API sends are passed on to webhooks. */
export async function forwardTransactionalEmailEvents(db: SupabaseClient, parsed: CampaignEvent[]): Promise<number> {
  const events = parsed.filter((e) => e.provider_id)
  if (!events.length) return 0
  const sends = await sendsByProvider(db, 'email', [...new Set(events.map((e) => e.provider_id!))])
  let passed = 0
  for (const e of events) {
    const send = sends.get(e.provider_id!)
    if (!send) continue
    // A spam complaint says nothing about delivery, so it leaves the status.
    if (e.type === 'delivered') await setStatus(db, send.id, 'delivered')
    else if (e.type === 'bounce' || e.type === 'dropped') await setStatus(db, send.id, 'failed')
    if (!(await firstTime(db, `email:${e.event_id}`, send.id))) continue
    await announce(db, send, STATUS[e.type] ?? e.type, new Date().toISOString(), e.type === 'delivered' ? null : { title: e.reason ?? STATUS[e.type] ?? e.type, details: e.reason ?? null })
    passed += 1
  }
  return passed
}
