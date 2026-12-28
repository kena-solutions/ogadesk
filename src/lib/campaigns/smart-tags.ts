// Looks up what the rich tags of a campaign need, for the people in one chunk. Service-role client.

import type { SupabaseClient } from '@supabase/supabase-js'

import { loadResolveData } from '@/lib/broadcasts/params'
import { bindTag, smartTags, smartValues, type TagRefs } from '@/lib/templates/variable-tags'
import type { Contact } from '@/types'

type Person = { name?: string | null; email?: string | null; phone?: string | null; company?: string | null }

/**
 * A function giving each person's values for the rich tags in these texts. A campaign without any costs no
 * queries.
 */
export async function loadSmartValues(
  db: SupabaseClient,
  input: { accountId: string; campaignId: string; sources: string[]; contactIds: string[] },
): Promise<(contactId: string, contact: Person) => Record<string, string>> {
  const found = smartTags(...input.sources)
  if (found.size === 0) return () => ({})

  const [{ data: fields }, { data: tagRows }, { data: camp }] = await Promise.all([
    db.from('custom_fields').select('id, field_name').eq('account_id', input.accountId),
    db.from('tags').select('id, name').eq('account_id', input.accountId),
    db.from('campaigns').select('name, channel, created_by, created_at').eq('id', input.campaignId).eq('account_id', input.accountId).maybeSingle(),
  ])
  const refs: TagRefs = { customFields: (fields ?? []) as TagRefs['customFields'], tags: (tagRows ?? []) as TagRefs['tags'] }
  const tags = new Map([...found].map(([key, m]) => [key, bindTag(m, refs)]))
  const campaign = camp as { name: string; channel: string; created_by: string | null; created_at: string } | null

  // Dates and greetings are written in the sender's language.
  const { data: profile } = campaign?.created_by ? await db.from('profiles').select('locale').eq('user_id', campaign.created_by).maybeSingle() : { data: null }

  // Rotating wordings move on each time a broadcast of the same name goes out again (a repeat).
  let run = 0
  if (campaign && [...tags.values()].some((m) => m.type === 'rotate' && m.value === 'turns')) {
    const { count } = await db.from('campaigns').select('id', { count: 'exact', head: true })
      .eq('account_id', input.accountId).eq('channel', campaign.channel).eq('name', campaign.name).lt('created_at', campaign.created_at)
    run = count ?? 0
  }

  const data = await loadResolveData(db, {
    accountId: input.accountId,
    contactIds: input.contactIds,
    language: (profile as { locale?: string | null } | null)?.locale || 'en',
    variables: Object.fromEntries(tags),
    run,
  })
  return (contactId, contact) => smartValues(tags, { ...contact, id: contactId } as Contact, data)
}
