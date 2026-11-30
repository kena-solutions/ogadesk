import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * Delete contacts by email from the CRM workspace (a business was deleted in the admin console). Matches
 * case-insensitively like the contact lookup does, only inside that workspace, and is fine when nothing matches.
 */
export async function removeContactsByEmail(db: SupabaseClient, workspaceId: string, emails: string[]): Promise<number> {
  let removed = 0
  for (const email of new Set(emails.map((e) => e.trim().toLowerCase()).filter(Boolean))) {
    const pattern = email.replace(/[\\%_]/g, (c) => `\\${c}`)
    const { data, error } = await db.from('contacts').delete().eq('account_id', workspaceId).ilike('email', pattern).select('id')
    if (error) throw new Error(`CRM contact delete failed: ${error.message}`)
    removed += data?.length ?? 0
  }
  return removed
}
