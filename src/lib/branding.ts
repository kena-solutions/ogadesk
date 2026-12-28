import type { SupabaseClient } from '@supabase/supabase-js'

import { assertFeature } from '@/lib/billing/entitlements'

/**
 * Whether this workspace's emails, unsubscribe page, forms and chat say "Powered by OgaDesk". Hidden only when
 * the workspace switched it off and its plan still allows that, so a downgrade brings it back. If either
 * cannot be read, it is shown.
 */
export async function showsBranding(db: SupabaseClient, accountId: string): Promise<boolean> {
  try {
    const { data } = await db.from('accounts').select('hide_branding').eq('id', accountId).maybeSingle()
    if ((data as { hide_branding?: boolean } | null)?.hide_branding !== true) return true
    await assertFeature(db, accountId, 'remove_branding')
    return false
  } catch {
    return true
  }
}
