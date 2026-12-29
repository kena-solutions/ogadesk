import type { SupabaseClient } from '@supabase/supabase-js'

import { createCampaign } from '@/lib/channels/email/campaign'
import { createSmsCampaign } from '@/lib/channels/sms/campaign'
import { enqueueOutbound } from '@/lib/outbound/queue'

// An automation step that sends an email or a text. It goes through the campaign engine as a one-person campaign,
// so the template, credits, opt-outs, sending hours, tracking and cost work exactly as in a broadcast, and the
// queue retries it. Whoever sets up the step is the one who confirms these people agreed to hear from them.

export interface AutomationSend {
  accountId: string
  userId: string | null
  automationId: string
  automationName: string
  channel: 'email' | 'sms'
  templateId: string
  contactId: string
  /** Email: a sender or a mailbox chosen on the step. */
  emailSenderId?: string
  mailboxId?: string
  /** SMS: a sender ID chosen on the step. */
  senderId?: string
}

export async function queueAutomationSend(db: SupabaseClient, send: AutomationSend): Promise<string> {
  const input = { name: `Automation: ${send.automationName}`.slice(0, 200), templateId: send.templateId, audience: { type: 'contacts', contactIds: [send.contactId] } as never, permissionConfirmed: true }
  const sender = send.channel === 'sms' ? { senderId: send.senderId } : { emailSenderId: send.emailSenderId, mailboxId: send.mailboxId }
  const { id } = send.channel === 'sms' ? await createSmsCampaign(db, send.accountId, send.userId, { ...input, ...sender }) : await createCampaign(db, send.accountId, send.userId, { ...input, ...sender })
  const now = new Date().toISOString()
  const { error: upErr } = await db.from('campaigns').update({ automation_id: send.automationId, status: 'sending', started_at: now, total_recipients: 1, send_mode: 'single' }).eq('id', id).eq('account_id', send.accountId)
  if (upErr) throw new Error(`Could not start the send: ${upErr.message}`)
  const { error: rcErr } = await db.from('campaign_recipients').insert({ campaign_id: id, account_id: send.accountId, contact_id: send.contactId, status: 'pending', chunk: 0 })
  if (rcErr) throw new Error(`Could not add the person: ${rcErr.message}`)
  const { data, error } = await db.from('outbound_messages').insert({
    account_id: send.accountId, channel: send.channel, conversation_id: null, idempotency_key: `camp:${id}:0`, source: 'campaign',
    status: 'queued', payload: { campaignId: id, safeRetry: true }, next_attempt_at: now,
  }).select('id').single()
  if (error || !data) throw new Error(`Could not queue the send: ${error?.message ?? 'unknown'}`)
  await enqueueOutbound((data as { id: string }).id, 0)
  return id
}
