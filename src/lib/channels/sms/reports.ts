import type { SupabaseClient } from '@supabase/supabase-js'

import { applyTransactionalSmsReport, isTransactionalSms } from '@/lib/templates/transactional-events'
import { dispatchWebhookEvent } from '@/lib/webhooks/deliver'

// Delivery reports from Africa's Talking. AT posts one form-encoded report per message to the callback URL set in
// its dashboard: id (the message id from the send), status (Sent, Submitted, Buffered, Rejected, Success, Failed),
// phoneNumber, networkCode, retryCount and, when it failed, failureReason (InsufficientCredit, UserInBlackList,
// UserDoesNotExist, NotNetworkSubscriber, ...) and deliveryTime. Field names are matched ignoring case. Checked
// against live reports from our own account (form-encoded: phoneNumber, retryCount, id, status = Success or Rejected,
// deliveryTime, networkCode; a Rejected one came with no failureReason). Unknown ids change nothing. What a report
// changes is also sent to the workspace's webhooks (message.status_updated, channel sms). A Rejected report does not
// give the credits back: AT does not refund us for it either.

export interface SmsReport {
  id: string
  status: string
  failureReason: string | null
  /** When AT says it reached the phone (ISO), when it sent one we can read. */
  deliveryTime?: string
}

/** A report from form or JSON fields, or null when it is not one. */
export function readReport(fields: Record<string, unknown>): SmsReport | null {
  const get = (k: string) => {
    const hit = Object.keys(fields).find((f) => f.toLowerCase() === k.toLowerCase())
    const v = hit ? fields[hit] : undefined
    return typeof v === 'string' || typeof v === 'number' ? String(v).trim() : ''
  }
  const id = get('id')
  const status = get('status')
  if (!id || !status || id.length > 100) return null
  const at = get('deliveryTime')
  const deliveryTime = at && !Number.isNaN(Date.parse(at)) ? new Date(at).toISOString() : undefined
  return { id, status, failureReason: get('failureReason').slice(0, 200) || null, ...(deliveryTime ? { deliveryTime } : {}) }
}

const FAILURE_TEXT: Record<string, string> = {
  insufficientcredit: 'The text could not be sent (provider balance). Please try again later.',
  userinblacklist: 'The number has blocked texts from this sender',
  userdoesnotexist: 'The number does not exist',
  notnetworksubscriber: 'The number is not on a supported network',
  userisinactive: 'The number is switched off or inactive',
  useraccountsuspended: 'The number is suspended',
  usernotsubscribedtoproduct: 'The number has not subscribed to this kind of message',
  deliveryfailure: 'The network could not deliver the text',
  absentsubscriber: 'The phone was off or out of coverage',
  handsetbusy: 'The phone was busy',
}

/** What to show for AT's failure code: a short sentence for the ones we know, the code itself for the rest. */
export function describeFailure(reason: string | null, status: string): string {
  const code = (reason ?? '').replace(/[^A-Za-z]/g, '').toLowerCase()
  return FAILURE_TEXT[code] ?? reason ?? (/^(rejected|failed)$/i.test(status) ? 'The network refused the text' : status)
}

/** On a block or do-not-disturb list: the person does not want texts, so we stop sending them. */
const OPT_OUT = /blacklist|blocked|do.?not.?disturb|dnd/i

/** Applies one report. Returns true when it matched a recipient and changed something. */
export async function applySmsReport(db: SupabaseClient, report: SmsReport): Promise<boolean> {
  const status = report.status.toLowerCase()
  const delivered = status === 'success' || status === 'delivered'
  const failed = status === 'failed' || status === 'rejected' || status === 'expired'
  if (!delivered && !failed) return false // Sent / Buffered: nothing new

  const { data } = await db.from('campaign_recipients').select('id, account_id, campaign_id, contact_id, status, contacts(phone)').eq('provider_id', report.id).limit(1).maybeSingle()
  const r = data as { id: string; account_id: string; campaign_id: string; contact_id: string; status: string; contacts?: { phone?: string | null } | { phone?: string | null }[] | null } | null
  // Not a campaign text: it may be one sent through the API, which has its own record.
  if (!r) return applyTransactionalSmsReport(db, report, describeFailure(report.failureReason, report.status))
  // Our own provider balance ran out: not the customer's fault, and it needs attention from us.
  if (failed && /insufficientcredit/i.test(report.failureReason ?? '')) console.error('[sms] Africa\'s Talking reports our account has no balance (InsufficientCredit)')

  // A repeat of the same report is recorded once.
  const { error } = await db.from('campaign_events').insert({
    account_id: r.account_id, campaign_id: r.campaign_id, recipient_id: r.id, channel: 'sms',
    type: delivered ? 'delivered' : 'failed', reason: delivered ? null : describeFailure(report.failureReason, report.status), event_id: `sms:${report.id}:${status}`,
  })
  if (error) return false

  if (delivered) await db.from('campaign_recipients').update({ status: 'delivered', delivered_at: report.deliveryTime ?? new Date().toISOString() }).eq('id', r.id).in('status', ['pending', 'sent'])
  else {
    await db.from('campaign_recipients').update({ status: 'failed', error: describeFailure(report.failureReason, report.status) }).eq('id', r.id).neq('status', 'failed')
    if (report.failureReason && OPT_OUT.test(report.failureReason)) await db.from('contacts').update({ sms_unsubscribed_at: new Date().toISOString() }).eq('id', r.contact_id).is('sms_unsubscribed_at', null)
  }
  const reason = delivered ? null : describeFailure(report.failureReason, report.status)
  const contact = Array.isArray(r.contacts) ? r.contacts[0] : r.contacts
  await dispatchWebhookEvent(db, r.account_id, 'message.status_updated', {
    channel: 'sms', campaign_id: r.campaign_id, recipient_id: r.id, contact_id: r.contact_id, to: contact?.phone ?? null,
    status: delivered ? 'delivered' : 'failed', timestamp: report.deliveryTime ?? new Date().toISOString(),
    error: reason ? { title: reason, details: report.failureReason } : null,
  })
  return true
}

const KEEP_DAYS = 14

/** Notes that a report arrived (matched a text or not) for the platform admin's list. Never throws. */
export async function logSmsReport(db: SupabaseClient, report: SmsReport | null): Promise<void> {
  try {
    let matched = false
    if (report) {
      const { data } = await db.from('campaign_recipients').select('id').eq('provider_id', report.id).limit(1).maybeSingle()
      matched = Boolean(data) || (await isTransactionalSms(db, report.id))
    }
    await db.from('sms_delivery_reports').insert({
      provider_id: report?.id ?? null, status: (report?.status ?? 'unreadable').slice(0, 40), failure_reason: report?.failureReason ?? null, matched,
    })
    // Tidy up now and then rather than on every report.
    if (Math.random() < 0.02) await db.from('sms_delivery_reports').delete().lt('received_at', new Date(Date.now() - KEEP_DAYS * 86_400_000).toISOString())
  } catch (err) {
    console.error('[sms report log]', err instanceof Error ? err.message : err)
  }
}
