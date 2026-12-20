// What each recipient's {{1}}, {{2}}… become. Shared by the browser send and the server scheduler.

import type { SupabaseClient } from '@supabase/supabase-js'
import { fetchAllInChunks } from '@/lib/supabase/paged-query'
import type { Contact } from '@/types'

/**
 * Variable mapping - each template placeholder (by key, usually "1", "2", …) is resolved at send time.
 * `field` maps to a built-in contact field (name/phone/email/company); `custom_field` maps to a
 * contact_custom_values.value row keyed by the custom_fields.id stored in `value`.
 */
export type VariableMapping =
  | { type: 'static'; value: string }
  | { type: 'field'; value: string }
  | { type: 'custom_field'; value: string }

/** contactId → (customFieldId → value). */
export type CustomValueIndex = Map<string, Map<string, string>>

export function resolveVariables(
  variables: Record<string, VariableMapping>,
  contact: Contact,
  customValues?: Map<string, string>,
): string[] {
  // Keys are typically "1","2",... - numeric-aware sort keeps {{1}} before {{10}}.
  const keys = Object.keys(variables).sort((a, b) => {
    const an = Number(a)
    const bn = Number(b)
    if (Number.isFinite(an) && Number.isFinite(bn)) return an - bn
    return a.localeCompare(b)
  })

  return keys.map((key) => {
    const v = variables[key]
    if (v.type === 'static') return v.value
    if (v.type === 'field') {
      const fieldMap: Record<string, string | undefined> = {
        name: contact.name,
        phone: contact.phone,
        email: contact.email,
        company: contact.company,
      }
      return fieldMap[v.value] ?? ''
    }
    return customValues?.get(v.value) ?? ''
  })
}

/** Bulk-fetch contact_custom_values for a set of contacts. */
export async function fetchCustomValueIndex(db: SupabaseClient, contactIds: string[]): Promise<CustomValueIndex> {
  const index: CustomValueIndex = new Map()
  const rows = await fetchAllInChunks<{ contact_id: string; custom_field_id: string; value: string | null }, string>(
    contactIds,
    (slice, from, to) =>
      db.from('contact_custom_values').select('contact_id, custom_field_id, value').in('contact_id', slice).order('id').range(from, to),
  )
  for (const row of rows) {
    const bucket = index.get(row.contact_id) ?? new Map<string, string>()
    bucket.set(row.custom_field_id, row.value ?? '')
    index.set(row.contact_id, bucket)
  }
  return index
}
