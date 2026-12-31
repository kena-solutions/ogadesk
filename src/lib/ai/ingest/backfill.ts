import type { SupabaseClient } from '@supabase/supabase-js'
import { loadEmbedder } from '../embedder'

/** Accounts tried per cron tick, so one tick never spends its budget on loading keys. */
const ACCOUNTS_PER_RUN = 3

/**
 * Documents stored without embeddings (keyword-only search) are queued again once their account can embed, so adding
 * a key, or the platform turning embeddings on, fixes search without anyone pressing Reindex. The database function
 * leaves out documents tried in the last 6 hours, so an account whose embedder cannot actually embed is not retried
 * every 5 minutes. The normal queue run that follows indexes what was queued here.
 */
export async function requeueKeywordOnly(db: SupabaseClient, opts: { limit?: number } = {}): Promise<{ requeued: number }> {
  const { data, error } = await db.rpc('ai_keyword_only_documents', { p_limit: opts.limit ?? 20 })
  if (error || !Array.isArray(data) || data.length === 0) return { requeued: 0 }

  const byAccount = new Map<string, string[]>()
  for (const r of data as { account_id: string; document_id: string }[]) {
    byAccount.set(r.account_id, [...(byAccount.get(r.account_id) ?? []), r.document_id])
  }

  let requeued = 0
  for (const [accountId, ids] of [...byAccount].slice(0, ACCOUNTS_PER_RUN)) {
    const { source } = await loadEmbedder(db, accountId)
    if (source === 'none') continue
    const { error: upErr } = await db
      .from('ai_knowledge_documents')
      .update({ status: 'queued', error: null, content_hash: null })
      .in('id', ids)
      .eq('account_id', accountId)
    if (!upErr) requeued += ids.length
  }
  return { requeued }
}
