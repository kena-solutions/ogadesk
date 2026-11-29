import type { SupabaseClient } from '@supabase/supabase-js'

import type { AdNetwork, AdSpendRow, FetchWindow } from './types'

/** Last `days` days up to and including today (UTC). Ad platforms restate recent days, so each sync re-pulls the window. */
export function syncWindow(days = 30, now: Date = new Date()): FetchWindow {
  const iso = (d: Date) => d.toISOString().slice(0, 10)
  return { since: iso(new Date(now.getTime() - (days - 1) * 86_400_000)), until: iso(now) }
}

/** Upserts one sync's rows (one row per ad per day) and writes the sync log + integration health. Returns rows written. */
export async function recordSpend(
  db: SupabaseClient,
  target: { accountId: string; integrationId: string; network: AdNetwork },
  rows: AdSpendRow[],
): Promise<number> {
  for (let i = 0; i < rows.length; i += 500) {
    const chunk = rows.slice(i, i + 500).map((r) => ({ ...r, account_id: target.accountId, integration_id: target.integrationId, network: target.network }))
    const { error } = await db.from('ad_spend_daily').upsert(chunk, { onConflict: 'integration_id,day,ad_id' })
    if (error) throw new Error(`Could not save spend: ${error.message}`)
  }
  await db.from('integration_sync_log').insert({ account_id: target.accountId, integration_id: target.integrationId, type: 'sync', status: 'ok', rows_count: rows.length })
  await db.from('integrations').update({ last_ok_at: new Date().toISOString(), last_error: null, status: 'connected' }).eq('id', target.integrationId)
  return rows.length
}

/** Records a failed sync; an auth failure flips the integration to needs_reauth so the card asks to reconnect. */
export async function recordSyncFailure(db: SupabaseClient, target: { accountId: string; integrationId: string }, message: string, authFailed: boolean) {
  await db.from('integration_sync_log').insert({ account_id: target.accountId, integration_id: target.integrationId, type: 'sync', status: 'error', message: message.slice(0, 300) })
  await db
    .from('integrations')
    .update({ last_error_at: new Date().toISOString(), last_error: message.slice(0, 300), ...(authFailed ? { status: 'needs_reauth' } : {}) })
    .eq('id', target.integrationId)
}
