import type { SupabaseClient } from '@supabase/supabase-js'

import { looksAutomatic } from '@/lib/campaigns/tracking'

import { applyEventMessages, type Hit } from './campaign-events'
import { enqueueEventMessages } from './event-queue'

/** Records a hit: on the events queue when there is one, else straight away. Never throws: a hit must not break the page. */
export async function recordHit(db: SupabaseClient, hit: Omit<Hit, 'id'>): Promise<void> {
  const message = { hits: [{ ...hit, id: crypto.randomUUID() }] }
  try {
    if (!(await enqueueEventMessages([message]))) await applyEventMessages(db, [message])
  } catch (err) {
    console.error('[email hits] not recorded:', err instanceof Error ? err.message : err)
  }
}

/** The link a tracked click points at, and how long after sending the click came. Null = not ours or gone. */
export async function clickTarget(db: SupabaseClient, recipientId: string, index: number): Promise<{ url: string; sinceSentMs: number | null } | null> {
  const { data } = await db.from('campaign_recipients').select('sent_at, campaign:campaigns(links)').eq('id', recipientId).maybeSingle()
  const row = data as unknown as { sent_at: string | null; campaign: { links: string[] } | null } | null
  const url = row?.campaign?.links?.[index]
  if (!url || !/^https?:\/\//i.test(url)) return null
  return { url, sinceSentMs: row?.sent_at ? Date.now() - new Date(row.sent_at).getTime() : null }
}

export { looksAutomatic }
