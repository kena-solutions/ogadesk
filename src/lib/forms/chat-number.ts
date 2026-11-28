import type { SupabaseClient } from '@supabase/supabase-js'

import type { FormSettings } from './types'

type Db = SupabaseClient

export async function businessNumber(db: Db, accountId: string, configId?: string): Promise<string | null> {
  let q = db.from('whatsapp_config').select('display_phone_number').eq('account_id', accountId)
  if (configId) q = q.eq('id', configId)
  const { data } = await q.limit(1)
  const row = (data ?? [])[0] as { display_phone_number?: string | null } | undefined
  return row?.display_phone_number ?? null
}

/**
 * The number the visitor's WhatsApp chat opens: one typed by hand, else the chosen connection (when it
 * still exists), else the form's sending number / the first connected one.
 */
export async function chatNumber(db: Db, accountId: string, settings: FormSettings): Promise<string | null> {
  const { whatsappNumber, whatsappConfigId } = settings.success
  if (whatsappNumber) return whatsappNumber
  const chosen = whatsappConfigId ? await businessNumber(db, accountId, whatsappConfigId) : null
  if (chosen) return chosen
  return businessNumber(db, accountId, settings.whatsappConfigId)
}
