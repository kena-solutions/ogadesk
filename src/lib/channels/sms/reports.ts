import type { SupabaseClient } from '@supabase/supabase-js'

// Delivery reports from Africa's Talking. AT posts one per message to the callback URL set in its dashboard.
// The fields read here (id, status, failureReason) follow AT's usual delivery-report shape and are tolerant
// of case; they still need a check against a real report. Unknown ids change nothing.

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

  // A repeat of the same report is recorded once.
  const { error } = await db.from('campaign_events').insert({
    account_id: r.account_id, campaign_id: r.campaign_id, recipient_id: r.id, channel: 'sms',
    type: delivered ? 'delivered' : 'failed', reason: delivered ? null : report.failureReason ?? report.status, event_id: `sms:${report.id}:${status}`,
  })
  if (error) return false

  if (delivered) await db.from('campaign_recipients').update({ status: 'delivered', delivered_at: new Date().toISOString() }).eq('id', r.id).in('status', ['pending', 'sent'])
  else {
    await db.from('campaign_recipients').update({ status: 'failed', error: report.failureReason ?? report.status }).eq('id', r.id).neq('status', 'failed')
    if (report.failureReason && OPT_OUT.test(report.failureReason)) await db.from('contacts').update({ sms_unsubscribed_at: new Date().toISOString() }).eq('id', r.contact_id).is('sms_unsubscribed_at', null)
  }
  return true
}
