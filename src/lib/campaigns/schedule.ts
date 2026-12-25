import type { SupabaseClient } from '@supabase/supabase-js'

import { CampaignError, startCampaign } from '@/lib/channels/email/campaign'

// Send later: a draft is parked as "scheduled" with a time; the five-minute sweep starts it once the time has come.

export const MIN_AHEAD_MS = 5 * 60_000
export const MAX_AHEAD_MS = 90 * 86_400_000

/** The chosen time, or a CampaignError when it is not a date, too soon or too far away. */
export function parseScheduledAt(value: unknown, now = Date.now()): Date {
  const date = typeof value === 'string' ? new Date(value) : null
  if (!date || Number.isNaN(date.getTime())) throw new CampaignError('invalid', 'Pick a valid date and time.')
  if (date.getTime() < now + MIN_AHEAD_MS - 30_000) throw new CampaignError('invalid_schedule', 'Pick a time at least 5 minutes from now.')
  if (date.getTime() > now + MAX_AHEAD_MS) throw new CampaignError('invalid_schedule', 'Pick a time within the next 90 days.')
  return date
}

/** Parks a draft until `when`. */
export async function scheduleCampaign(db: SupabaseClient, accountId: string, campaignId: string, when: Date): Promise<void> {
  const { data } = await db.from('campaigns').update({ status: 'scheduled', scheduled_at: when.toISOString(), updated_at: new Date().toISOString() })
    .eq('id', campaignId).eq('account_id', accountId).eq('status', 'draft').select('id').maybeSingle()
  if (!data) throw new CampaignError('not_draft', 'This campaign was already started.')
}

/** Starts every scheduled campaign whose time has come. Each is claimed first, so two sweeps never start it twice. */
export async function startDueCampaigns(db: SupabaseClient, now = new Date()): Promise<number> {
  const { data } = await db.from('campaigns').select('id, account_id').eq('status', 'scheduled').lte('scheduled_at', now.toISOString()).order('scheduled_at').limit(20)
  let started = 0
  for (const c of (data ?? []) as { id: string; account_id: string }[]) {
    const { data: claimed } = await db.from('campaigns').update({ status: 'draft', updated_at: now.toISOString() }).eq('id', c.id).eq('status', 'scheduled').select('id').maybeSingle()
    if (!claimed) continue
    try {
      await startCampaign(db, c.account_id, c.id)
      started += 1
    } catch (err) {
      // Nobody could be reached (or a real fault): it will not start by itself again.
      console.error('[campaigns] scheduled start failed:', err instanceof Error ? err.message : err)
      await db.from('campaigns').update({ status: 'failed', finished_at: new Date().toISOString() }).eq('id', c.id).eq('status', 'draft')
    }
  }
  return started
}
