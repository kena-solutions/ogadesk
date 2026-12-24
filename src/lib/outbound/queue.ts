import type { SupabaseClient } from '@supabase/supabase-js'

import { PostShibaError, type OutboundEmail, type PostShibaClient } from '@/lib/channels/email/postshiba'
import { dispatchWebhookEvent } from '@/lib/webhooks/deliver'
import { MetaApiError } from '@/lib/whatsapp/meta-api'

// ============================================================
// The send queue (table outbound_messages, migration 190). A message that could not leave because
// the provider said "slow down" waits here and is retried by the drain cron. Nothing is repeated
// unless repeating it cannot send twice. Every function takes the service-role client.
// ============================================================

export interface OutboundRow {
  id: string
  account_id: string
  channel: 'email' | 'whatsapp' | 'sms'
  conversation_id: string | null
  message_id: string | null
  payload: Record<string, unknown>
  status: 'queued' | 'sending' | 'sent' | 'failed' | 'uncertain' | 'cancelled'
  attempts: number
  throttled: number
  expires_at: string
  idempotency_key?: string
  source?: string | null
}

export interface EmailPayload {
  /** The exact request body: a repeat must be byte for byte the same. */
  body: string
  clusterId: string | null
  /** True when the provider de-duplicates repeats, so an unanswered send may be tried again. */
  safeRetry: boolean
  /** What claim_email_send answered, to give the allowance back if it never leaves. */
  claim: string
}

export type Outcome =
  | { state: 'sent'; providerId: string | null }
  | { state: 'queued'; waitMs: number; throttled: boolean; error: string }
  | { state: 'failed'; error: string }
  | { state: 'uncertain'; error: string }

const LOCK_MS = 5 * 60_000
const after = (ms: number) => new Date(Date.now() + ms).toISOString()
const backoffMs = (attempts: number) => Math.min(2 ** Math.max(attempts, 1), 60) * 60_000

export function classifyEmailError(err: unknown, safeRetry: boolean, attempts = 1): Outcome {
  const message = err instanceof Error ? err.message : 'Unknown error'
  if (!(err instanceof PostShibaError)) return { state: 'uncertain', error: message }
  // A 429 was refused, so it is always safe to send later.
  if (err.status === 429) {
    const seconds = err.retryAfterSec ?? (err.code === 'throttled' ? 600 : 60)
    return { state: 'queued', waitMs: seconds * 1000, throttled: true, error: message }
  }
  const unanswered = err.status === 0 || err.status >= 500 || (err.status === 409 && err.code !== 'idempotency_conflict')
  if (!unanswered) return { state: 'failed', error: message }
  return safeRetry ? { state: 'queued', waitMs: backoffMs(attempts), throttled: false, error: message } : { state: 'uncertain', error: message }
}

export async function sendQueuedEmail(client: PostShibaClient, rowId: string, payload: EmailPayload, attempts = 1): Promise<Outcome> {
  const email = JSON.parse(payload.body) as OutboundEmail
  let safeRetry = payload.safeRetry
  try {
    let sent
    if (payload.clusterId) {
      try {
        sent = await client.sendEmail(email, { clusterId: payload.clusterId, key: `ogadesk-${rowId}` })
      } catch (err) {
        if (!(err instanceof PostShibaError) || err.status !== 404) throw err
        // That route is not there for this cluster: nothing was accepted, so use the plain one.
        safeRetry = false
        sent = await client.sendEmail(email)
      }
    } else sent = await client.sendEmail(email)
    if (sent.queued === false) return { state: 'failed', error: 'This address has bounced or complained before, so it was not sent.' }
    return { state: 'sent', providerId: sent.message_id ?? null }
  } catch (err) {
    return classifyEmailError(err, safeRetry, attempts)
  }
}

/** WhatsApp refused the message for sending too fast; nothing went out. */
export function isMetaRateLimit(err: unknown): boolean {
  return err instanceof MetaApiError && (err.httpStatus === 429 || [4, 80007, 130429, 131056].includes(err.code ?? 0))
}

export type Reservation = { id: string } | { existing: { status: OutboundRow['status']; message_id: string | null; conversation_id: string | null } }

/** Takes the (account, key) slot. A slot that failed for good may be taken again. */
export async function reserveOutbound(
  db: SupabaseClient,
  row: { accountId: string; channel: OutboundRow['channel']; conversationId: string | null; key: string },
): Promise<Reservation> {
  const insert = () =>
    db.from('outbound_messages').insert({
      account_id: row.accountId,
      channel: row.channel,
      conversation_id: row.conversationId,
      idempotency_key: row.key,
      status: 'sending',
      attempts: 1,
      locked_until: after(LOCK_MS),
    }).select('id').single()
  let { data, error } = await insert()
  if (error?.code === '23505') {
    const { data: found } = await db.from('outbound_messages').select('id, status, message_id, conversation_id').eq('account_id', row.accountId).eq('idempotency_key', row.key).maybeSingle()
    const existing = found as { id: string; status: OutboundRow['status']; message_id: string | null; conversation_id: string | null } | null
    if (existing && existing.status !== 'failed' && existing.status !== 'cancelled') return { existing }
    if (existing) await db.from('outbound_messages').delete().eq('id', existing.id)
    ;({ data, error } = await insert())
  }
  if (error || !data) throw new Error(`Could not queue the message: ${error?.message ?? 'unknown'}`)
  return { id: (data as { id: string }).id }
}

export async function updateOutbound(db: SupabaseClient, id: string, values: Record<string, unknown>): Promise<void> {
  const { error } = await db.from('outbound_messages').update(values).eq('id', id)
  if (error) console.error('[outbound] update failed:', error.message)
}

/** Cloudflare Queues holds a delayed message for 12 hours at most. */
export const MAX_DELAY_SEC = 43_200
export const delaySeconds = (ms: number) => Math.min(Math.max(Math.ceil(ms / 1000), 0), MAX_DELAY_SEC)

/** Puts a waiting row on the Cloudflare queue. False = not there; the five-minute sweep picks it up. */
export async function enqueueOutbound(id: string, waitMs = 0): Promise<boolean> {
  try {
    const { getCloudflareContext } = await import('@opennextjs/cloudflare')
    const env = getCloudflareContext().env as unknown as { OUTBOUND_QUEUE?: { send(body: unknown, options?: { delaySeconds: number }): Promise<void> } }
    if (!env.OUTBOUND_QUEUE) return false
    await env.OUTBOUND_QUEUE.send({ id }, { delaySeconds: delaySeconds(waitMs) })
    return true
  } catch (err) {
    console.error('[outbound] enqueue failed:', err instanceof Error ? err.message : err)
    return false
  }
}

/** Is an earlier message of this thread still waiting? A newer one must not overtake it. */
export async function hasQueuedAhead(db: SupabaseClient, conversationId: string, ownId: string | null = null): Promise<boolean> {
  try {
    let query = db.from('outbound_messages').select('id').eq('conversation_id', conversationId).eq('status', 'queued')
    if (ownId) query = query.neq('id', ownId)
    const { data } = await query.limit(1)
    return ((data as unknown[] | null)?.length ?? 0) > 0
  } catch {
    return false
  }
}

/** The email limit is the platform's, not one workspace's: everything waiting waits together. */
export async function pauseEmailQueue(db: SupabaseClient, waitMs: number): Promise<void> {
  const until = after(waitMs)
  await db.from('outbound_messages').update({ next_attempt_at: until }).eq('channel', 'email').eq('status', 'queued').lt('next_attempt_at', until)
}

/** Records what happened to a claimed row, its chat bubble and, when asked, the customer's webhooks. */
export async function settleOutbound(db: SupabaseClient, row: OutboundRow, outcome: Outcome, announce = false): Promise<Outcome['state']> {
  if (outcome.state === 'queued' && new Date(row.expires_at).getTime() < Date.now() + outcome.waitMs) {
    outcome = { state: 'failed', error: `Gave up after a day of retries: ${outcome.error}` }
  }
  const base = { status: outcome.state, locked_until: null }
  if (outcome.state === 'queued') {
    await updateOutbound(db, row.id, { ...base, last_error: outcome.error, next_attempt_at: after(outcome.waitMs), throttled: row.throttled + (outcome.throttled ? 1 : 0) })
    if (outcome.throttled && row.channel === 'email') await pauseEmailQueue(db, outcome.waitMs)
    return outcome.state
  }
  if (outcome.state === 'uncertain') {
    // The bubble stays pending: a delivery report, or a person in the admin console, settles it.
    await updateOutbound(db, row.id, { ...base, last_error: outcome.error })
    return outcome.state
  }
  if (outcome.state === 'sent') {
    await updateOutbound(db, row.id, { ...base, sent_at: new Date().toISOString(), last_error: null, payload: {} })
    if (row.message_id && row.channel === 'email') {
      await db.from('messages').update({ status: 'sent', email_provider_id: outcome.providerId }).eq('id', row.message_id).eq('status', 'sending')
    }
  } else {
    await updateOutbound(db, row.id, { ...base, last_error: outcome.error, payload: {} })
    if (row.message_id) {
      await db.from('messages').update({ status: 'failed', error_title: 'Not sent', error_details: outcome.error.slice(0, 300) }).eq('id', row.message_id).eq('status', 'sending')
    }
    const claim = (row.payload as { claim?: string }).claim
    if (row.channel === 'email' && claim) await db.rpc('release_email_send', { p_account: row.account_id, p_claim: claim })
  }
  if (announce && row.message_id) {
    await dispatchWebhookEvent(db, row.account_id, 'message.status_updated', {
      message_id: row.message_id,
      conversation_id: row.conversation_id,
      channel: row.channel,
      status: outcome.state,
      timestamp: new Date().toISOString(),
      error: outcome.state === 'failed' ? { title: 'Not sent', details: outcome.error.slice(0, 300) } : null,
    })
  }
  return outcome.state
}
