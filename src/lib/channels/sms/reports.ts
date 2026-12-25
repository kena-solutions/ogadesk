import type { SupabaseClient } from '@supabase/supabase-js'

// Delivery reports from Africa's Talking. AT posts one form-encoded report per message to the callback URL set in
// its dashboard: id (the message id from the send), status (Sent, Submitted, Buffered, Rejected, Success, Failed),
// phoneNumber, networkCode, retryCount and, when it failed, failureReason (InsufficientCredit, UserInBlackList,
// UserDoesNotExist, NotNetworkSubscriber, ...). Field names are matched ignoring case. These come from AT's
// documented shape and have not yet been checked against a captured report from our own account. Unknown ids
// change nothing.

export interface SmsReport {
  id: string
  status: string
  failureReason: string | null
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
  return { id, status, failureReason: get('failureReason').slice(0, 200) || null }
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
  return FAILURE_TEXT[code] ?? reason ?? status
}

/** On a block or do-not-disturb list: the person does not want texts, so we stop sending them. */
const OPT_OUT = /blacklist|blocked|do.?not.?disturb|dnd/i

/** Applies one report. Returns true when it matched a recipient and changed something. */
export async function applySmsReport(db: SupabaseClient, report: SmsReport): Promise<boolean> {
  const status = report.status.toLowerCase()
  const delivered = status === 'success' || status === 'delivered'
  const failed = status === 'failed' || status === 'rejected' || status === 'expired'
  if (!delivered && !failed) return false // Sent / Buffered: nothing new

  const { data } = await db.from('campaign_recipients').select('id, account_id, campaign_id, contact_id, status').eq('provider_id', report.id).limit(1).maybeSingle()
  const r = data as { id: string; account_id: string; campaign_id: string; contact_id: string; status: string } | null
  if (!r) return false
  // Our own provider balance ran out: not the customer's fault, and it needs attention from us.
  if (failed && /insufficientcredit/i.test(report.failureReason ?? '')) console.error('[sms] Africa\'s Talking reports our account has no balance (InsufficientCredit)')

  // A repeat of the same report is recorded once.
  const { error } = await db.from('campaign_events').insert({
    account_id: r.account_id, campaign_id: r.campaign_id, recipient_id: r.id, channel: 'sms',
    type: delivered ? 'delivered' : 'failed', reason: delivered ? null : describeFailure(report.failureReason, report.status), event_id: `sms:${report.id}:${status}`,
  })
  if (error) return false

  if (delivered) await db.from('campaign_recipients').update({ status: 'delivered', delivered_at: new Date().toISOString() }).eq('id', r.id).in('status', ['pending', 'sent'])
  else {
    await db.from('campaign_recipients').update({ status: 'failed', error: describeFailure(report.failureReason, report.status) }).eq('id', r.id).neq('status', 'failed')
    if (report.failureReason && OPT_OUT.test(report.failureReason)) await db.from('contacts').update({ sms_unsubscribed_at: new Date().toISOString() }).eq('id', r.contact_id).is('sms_unsubscribed_at', null)
  }
  return true
}
