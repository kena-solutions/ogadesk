import type { SupabaseClient } from '@supabase/supabase-js'

import { decrypt } from '@/lib/whatsapp/encryption'
import { sendMetaEvent } from './meta'
import { sendTiktokEvent } from './tiktok'
import { ConversionError, ConversionSkip, type ConversionInput, type Fetcher } from './types'

// Sends queued conversion events (conversion_events, filled by the deals trigger in migration 158). Same contract as the
// CRM outbox: claim with SKIP LOCKED, count the attempt at claim time, back off, give up after MAX_ATTEMPTS.

export const BACKOFF_SECONDS = [60, 300, 1800, 7200, 43200] as const
export const MAX_ATTEMPTS = BACKOFF_SECONDS.length + 1

export interface EventRow {
  id: string
  account_id: string
  integration_id: string
  network: 'meta' | 'tiktok'
  event: 'lead' | 'purchase'
  deal_id: string | null
  contact_id: string | null
  value: number | string | null
  currency: string | null
  event_time: string
  dedupe_key: string
  attempts: number
}

/** What to do with a failed attempt: retry later (with the wait) or give up. Pure. */
export function afterFailure(attempts: number, retryable: boolean): { dead: true } | { dead: false; waitSeconds: number } {
  if (!retryable || attempts >= MAX_ATTEMPTS) return { dead: true }
  return { dead: false, waitSeconds: BACKOFF_SECONDS[Math.min(attempts, BACKOFF_SECONDS.length) - 1] }
}

export interface FlushResult {
  claimed: number
  sent: number
  skipped: number
  retried: number
  dead: number
}

interface IntegrationRow {
  id: string
  kind: string
  status: string
  config: { dataset_id?: string; test_event_code?: string | null }
  secrets: string | null
}

async function wabaFor(db: SupabaseClient, accountId: string, contactId: string): Promise<string | null> {
  const { data: conv } = await db.from('conversations').select('whatsapp_config_id').eq('contact_id', contactId).not('whatsapp_config_id', 'is', null).order('created_at', { ascending: false }).limit(1).maybeSingle()
  if (conv?.whatsapp_config_id) {
    const { data } = await db.from('whatsapp_config').select('waba_id').eq('id', conv.whatsapp_config_id).maybeSingle()
    if (data?.waba_id) return String(data.waba_id)
  }
  const { data: first } = await db.from('whatsapp_config').select('waba_id').eq('account_id', accountId).not('waba_id', 'is', null).order('created_at').limit(1).maybeSingle()
  return first?.waba_id ? String(first.waba_id) : null
}

/** Sends one event. Resolves on success; throws ConversionSkip (nothing to match) or ConversionError. */
export async function deliver(db: SupabaseClient, row: EventRow, f: Fetcher = fetch): Promise<void> {
  const { data: integration } = await db.from('integrations').select('id, kind, status, config, secrets').eq('id', row.integration_id).maybeSingle()
  const i = integration as IntegrationRow | null
  if (!i) throw new ConversionSkip('The integration was removed.')
  if (i.status === 'disabled') throw new ConversionSkip('The integration is paused.')
  let token = ''
  try {
    token = (JSON.parse(decrypt(i.secrets ?? '')) as { access_token?: string }).access_token ?? ''
  } catch {
    /* handled below */
  }
  if (!token || !i.config.dataset_id) throw new ConversionError('The access token or dataset id is missing. Reconnect.', false, true)

  const { data: c } = row.contact_id
    ? await db.from('contacts').select('ctwa_clid, click_ids, phone_normalized, email').eq('id', row.contact_id).maybeSingle()
    : { data: null }
  if (!c) throw new ConversionSkip('The contact no longer exists.')
  const input: ConversionInput = {
    eventId: row.dedupe_key,
    event: row.event,
    eventTime: Math.floor(new Date(row.event_time).getTime() / 1000),
    value: row.value === null ? null : Number(row.value),
    currency: row.currency,
    contact: {
      ctwaClid: (c.ctwa_clid as string | null) ?? null,
      ttclid: ((c.click_ids as Record<string, string> | null)?.ttclid as string | undefined) ?? null,
      phone: (c.phone_normalized as string | null) ?? null,
      email: (c.email as string | null) ?? null,
    },
    wabaId: row.network === 'meta' ? await wabaFor(db, row.account_id, row.contact_id as string) : null,
  }
  const opts = { testEventCode: i.config.test_event_code ?? null }
  if (row.network === 'meta') await sendMetaEvent(token, i.config.dataset_id, input, opts, f)
  else await sendTiktokEvent(token, i.config.dataset_id, input, opts, f)
}

/** Process up to `limit` due events. Safe to call concurrently. */
export async function flushConversions(db: SupabaseClient, limit = 20, f: Fetcher = fetch, nowMs: number = Date.now()): Promise<FlushResult> {
  const result: FlushResult = { claimed: 0, sent: 0, skipped: 0, retried: 0, dead: 0 }
  const { data, error } = await db.rpc('conversion_claim', { p_limit: limit })
  if (error) {
    console.error('[conversions] claim failed:', error.message)
    return result
  }
  const rows = (data ?? []) as EventRow[]
  result.claimed = rows.length

  for (const row of rows) {
    const log = (status: 'ok' | 'error', message: string) =>
      db.from('integration_sync_log').insert({ account_id: row.account_id, integration_id: row.integration_id, type: 'event', status, message: message.slice(0, 300), rows_count: 1 })
    try {
      await deliver(db, row, f)
      await db.from('conversion_events').update({ status: 'sent', sent_at: new Date(nowMs).toISOString(), locked_at: null, last_error: null }).eq('id', row.id)
      await db.from('integrations').update({ last_ok_at: new Date(nowMs).toISOString(), last_error: null }).eq('id', row.integration_id)
      await log('ok', `${row.event} sent`)
      result.sent++
    } catch (err) {
      if (err instanceof ConversionSkip) {
        await db.from('conversion_events').update({ status: 'skipped', locked_at: null, last_error: err.message }).eq('id', row.id)
        await log('ok', `${row.event} skipped: ${err.message}`)
        result.skipped++
        continue
      }
      const message = err instanceof Error ? err.message : String(err)
      const retryable = err instanceof ConversionError ? err.retryable : true
      if (err instanceof ConversionError && err.authFailed) {
        await db.from('integrations').update({ status: 'needs_reauth', last_error: message.slice(0, 300), last_error_at: new Date(nowMs).toISOString() }).eq('id', row.integration_id)
      }
      const next = afterFailure(row.attempts, retryable)
      await log('error', message)
      if (next.dead) {
        await db.from('conversion_events').update({ status: 'dead', locked_at: null, last_error: message }).eq('id', row.id)
        result.dead++
      } else {
        await db.from('conversion_events').update({ status: 'pending', locked_at: null, last_error: message, next_attempt_at: new Date(nowMs + next.waitSeconds * 1000).toISOString() }).eq('id', row.id)
        result.retried++
      }
    }
  }
  // Housekeeping: keep a month of finished events for the delivery log.
  await db.from('conversion_events').delete().in('status', ['sent', 'skipped']).lt('created_at', new Date(nowMs - 30 * 86_400_000).toISOString())
  return result
}
