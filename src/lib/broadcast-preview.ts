import type { SupabaseClient } from '@supabase/supabase-js'

import { resolveAudienceContacts, type AudienceConfig, type CsvAudienceRow } from '@/lib/broadcast-audience'
import { isBlocked, isPlanArchived } from '@/lib/contacts/block-guard'
import { normalizeKey } from '@/lib/contacts/dedupe'
import type { Contact } from '@/types'

export const PREVIEW_LIMIT = 50

/** CSV rows as they would be sent: the saved contact when the number is known, else the row. Writes nothing. */
async function previewCsv(db: SupabaseClient, rows: CsvAudienceRow[]): Promise<Contact[]> {
  const shown = rows.slice(0, PREVIEW_LIMIT)
  const keys = shown.map((r) => normalizeKey(r.phone)).filter(Boolean)
  const { data } = keys.length ? await db.from('contacts').select('*').in('phone_normalized', keys) : { data: [] }
  const known = new Map(((data ?? []) as Contact[]).map((c) => [normalizeKey(c.phone ?? ''), c]))
  return shown.map((r, i) => known.get(normalizeKey(r.phone)) ?? ({ id: `csv-${i}`, phone: r.phone, name: r.name } as Contact))
}

/** The first contacts a broadcast to this audience would reach, for the personalize preview. */
export async function fetchPreviewContacts(db: SupabaseClient, audience: AudienceConfig): Promise<Contact[]> {
  // "Everyone" without exclusions needs no full read of the contact list.
  if (audience.type === 'all' && !audience.excludeTagIds?.length) {
    const { data, error } = await db.from('contacts').select('*').order('id').limit(PREVIEW_LIMIT)
    if (error) throw new Error(error.message)
    return ((data ?? []) as Contact[]).filter((c) => !isBlocked(c) && !isPlanArchived(c))
  }
  const trimmed = audience.type === 'contacts' ? { ...audience, contactIds: audience.contactIds?.slice(0, PREVIEW_LIMIT) } : audience
  const contacts = await resolveAudienceContacts(db, trimmed, (rows) => previewCsv(db, rows))
  return contacts.slice(0, PREVIEW_LIMIT)
}
