import type { SupabaseClient } from '@supabase/supabase-js'

// Meta's callbacks name the person by their app-scoped id, kept on the connection as config.meta_user_id.

/** They removed the app: the saved sign-in no longer works. */
export async function flagMetaAdsDeauthorized(db: SupabaseClient, metaUserId: string): Promise<void> {
  const { error } = await db
    .from('integrations')
    .update({ status: 'needs_reauth', last_error: 'Access was removed in Facebook. Reconnect.', last_error_at: new Date().toISOString() })
    .eq('kind', 'meta_ads')
    .eq('config->>meta_user_id', metaUserId)
  if (error) throw new Error(error.message)
}

/** They asked for their data to be deleted: the connection goes, and its pairs, spend and log with it (cascade). */
export async function deleteMetaAdsData(db: SupabaseClient, metaUserId: string): Promise<void> {
  const { error } = await db.from('integrations').delete().eq('kind', 'meta_ads').eq('config->>meta_user_id', metaUserId)
  if (error) throw new Error(error.message)
}
