import type { SupabaseClient } from '@supabase/supabase-js'

import { AccountSuspendedError, assertAccountNotSuspended } from '@/lib/auth/suspension'
import { startDueCampaigns } from '@/lib/campaigns/schedule'
import { deliverCampaignChunk } from '@/lib/channels/email/campaign'
import { platformPostShiba } from '@/lib/channels/email/postshiba'
import { platformAt } from '@/lib/channels/sms/africastalking'
import { deliverSmsChunk } from '@/lib/channels/sms/campaign'
import { sendMessageToConversation, SendMessageError, type SendMessageParams } from '@/lib/whatsapp/send-message'

import { delaySeconds, enqueueOutbound, sendQueuedEmail, settleOutbound, type EmailPayload, type OutboundRow, type Outcome } from './queue'

async function sendQueuedWhatsApp(db: SupabaseClient, row: OutboundRow): Promise<Outcome> {
  const params = row.payload.params as SendMessageParams | undefined
  if (!params || !row.message_id) return { state: 'failed', error: 'The queued message is no longer there.' }
  try {
    await sendMessageToConversation(db, row.account_id, { ...params, idempotencyKey: undefined, queuedMessageId: row.message_id })
    return { state: 'sent', providerId: null }
  } catch (err) {
    if (!(err instanceof SendMessageError)) return { state: 'uncertain', error: err instanceof Error ? err.message : 'Unknown error' }
    if (err.code === 'rate_limited') return { state: 'queued', waitMs: Math.min(row.attempts, 30) * 60_000, throttled: true, error: err.message }
    if (err.code === 'send_unknown' || err.code === 'db_error') return { state: 'uncertain', error: err.message }
    return { state: 'failed', error: err.message }
  }
}

async function isSuspended(db: SupabaseClient, accountId: string): Promise<boolean> {
  try {
    await assertAccountNotSuspended(db, accountId)
    return false
  } catch (err) {
    if (err instanceof AccountSuspendedError) return true
    throw err
  }
}

/** One queued message. `retryAfterSec` tells the queue to hand it back later; without it, it is finished. */
export async function deliverOutbound(db: SupabaseClient, id: string): Promise<{ state: Outcome['state'] | 'wait' | 'done'; retryAfterSec?: number }> {
  const { data, error } = await db.rpc('claim_outbound', { p_id: id })
  if (error) throw new Error(`claim_outbound failed: ${error.message}`)
  const claim = data as { state: 'done' } | { state: 'wait'; seconds: number } | { state: 'claimed'; row: OutboundRow }
  if (claim.state === 'done') return { state: 'done' }
  if (claim.state === 'wait') return { state: 'wait', retryAfterSec: delaySeconds(claim.seconds * 1000) }

  const { row } = claim
  let outcome: Outcome
  if (row.channel === 'whatsapp') outcome = await sendQueuedWhatsApp(db, row)
  else if (await isSuspended(db, row.account_id)) outcome = { state: 'failed', error: 'This business is suspended.' }
  else if (row.channel === 'sms') {
    const at = await platformAt(db)
    outcome = at ? await deliverSmsChunk(db, at, row) : { state: 'queued', waitMs: 600_000, throttled: false, error: 'SMS is not set up.' }
  } else {
    const client = await platformPostShiba(db)
    outcome = !client
      ? { state: 'queued', waitMs: 600_000, throttled: false, error: 'Email is not set up.' }
      : row.source === 'campaign'
        ? await deliverCampaignChunk(db, client, row)
        : await sendQueuedEmail(client, row.id, row.payload as unknown as EmailPayload, row.attempts)
  }
  const state = await settleOutbound(db, row, outcome, true)
  return { state, ...(state === 'queued' && outcome.state === 'queued' ? { retryAfterSec: delaySeconds(outcome.waitMs) } : {}) }
}

/** The safety net: whatever is due but not on the queue goes back on it (or is sent here without one). */
export async function sweepOutbound(db: SupabaseClient): Promise<{ swept: number }> {
  // Housekeeping first, so a long send below cannot starve it: scheduled campaigns that are due, and old events.
  await startDueCampaigns(db).catch((err) => console.error('[outbound] due campaigns failed:', err instanceof Error ? err.message : err))
  await Promise.resolve(db.rpc('prune_campaign_events')).catch(() => null)
  const { data, error } = await db.rpc('sweep_outbound', { p_limit: 200 })
  if (error) throw new Error(`sweep_outbound failed: ${error.message}`)
  const ids = (data ?? []) as string[]
  const started = Date.now()
  for (const id of ids) {
    if (await enqueueOutbound(id)) continue
    if (Date.now() - started > 40_000) break
    await deliverOutbound(db, id).catch((err) => console.error('[outbound] send failed:', err instanceof Error ? err.message : err))
  }
  return { swept: ids.length }
}
