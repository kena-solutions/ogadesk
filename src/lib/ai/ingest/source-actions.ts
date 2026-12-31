// What "re-index" and "delete" do to one knowledge source. Shared by the single-source routes and the bulk route.
// Callers check account membership and edit permission first.
import type { SupabaseClient } from '@supabase/supabase-js'

import { queueSourceSync, type SourceRow } from './pipeline'

const KNOWLEDGE_BUCKET = 'knowledge-files'

/** Puts a source back in the indexing queue. Web pages are fetched again; other content is re-embedded. */
export async function queueReindex(admin: SupabaseClient, source: SourceRow): Promise<void> {
  if (source.type === 'url' || source.type === 'website') {
    await queueSourceSync(admin, source)
    return
  }
  // Clear the hash so unchanged text is still re-embedded.
  await admin.from('ai_knowledge_documents').update({ status: 'queued', error: null, content_hash: null }).eq('source_id', source.id)
  await admin.from('ai_knowledge_sources').update({ status: 'processing', error: null }).eq('id', source.id)
}

/** The uploaded file behind a deleted source, if it has one (only ever inside this account's folder). */
export async function removeSourceFile(admin: SupabaseClient, accountId: string, source: { type: string; config: unknown }): Promise<void> {
  const path = (source.config as { storagePath?: unknown } | null)?.storagePath
  if (source.type !== 'file' || typeof path !== 'string' || !path.startsWith(`account-${accountId}/`)) return
  const { error } = await admin.storage.from(KNOWLEDGE_BUCKET).remove([path])
  if (error) console.error('[ai/knowledge] file removal failed:', error)
}
