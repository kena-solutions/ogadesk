// The rich tags of a template worked out for one real contact (a transactional send). Service-role client.

import type { SupabaseClient } from '@supabase/supabase-js'

import { loadResolveData } from '@/lib/broadcasts/params'
import type { Contact } from '@/types'

import { bindTag, smartTags, smartValues, type TagRefs } from './variable-tags'

/** The saved contact's values for every rich tag in these texts, keyed for `fillTags`. Nothing is looked up when there are none. */
export async function loadTagValues(db: SupabaseClient, input: { accountId: string; contact: Contact; sources: string[]; language?: string }): Promise<Record<string, string>> {
  const found = smartTags(...input.sources)
  if (found.size === 0) return {}
  const [{ data: fields }, { data: tagRows }] = await Promise.all([
    db.from('custom_fields').select('id, field_name').eq('account_id', input.accountId),
    db.from('tags').select('id, name').eq('account_id', input.accountId),
  ])
  const refs: TagRefs = { customFields: (fields ?? []) as TagRefs['customFields'], tags: (tagRows ?? []) as TagRefs['tags'] }
  const tags = new Map([...found].map(([key, m]) => [key, bindTag(m, refs)]))
  const data = await loadResolveData(db, { accountId: input.accountId, contactIds: [input.contact.id], language: input.language || 'en', variables: Object.fromEntries(tags) })
  return smartValues(tags, input.contact, data)
}
