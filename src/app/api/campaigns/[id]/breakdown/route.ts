// GET → why people failed, and what happened hour by hour in the first 48 hours (any member).

import { CampaignError } from '@/lib/channels/email/campaign'
import { rowId } from '@/lib/channels/email/domains'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { withCampaigns } from '@/lib/campaigns/route-helpers'

const HOUR = 3_600_000
const reasonOf = (s: string | null) => (s ?? 'Unknown').replace(/\s+/g, ' ').trim().slice(0, 100) || 'Unknown'

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return withCampaigns('viewer', 'any', async (accountId) => {
    const db = supabaseAdmin()
    const campaignId = rowId(id)
    const { data: camp } = await db.from('campaigns').select('id, started_at').eq('id', campaignId).eq('account_id', accountId).maybeSingle()
    if (!camp) throw new CampaignError('not_found', 'Campaign not found.')
    const started = (camp as { started_at: string | null }).started_at

    const { data: failed } = await db.from('campaign_recipients').select('error').eq('campaign_id', campaignId).eq('account_id', accountId).eq('status', 'failed').limit(50_000)
    const counts = new Map<string, number>()
    for (const r of (failed ?? []) as { error: string | null }[]) counts.set(reasonOf(r.error), (counts.get(reasonOf(r.error)) ?? 0) + 1)
    const failures = [...counts].map(([reason, n]) => ({ reason, n })).sort((a, b) => b.n - a.n).slice(0, 10)

    const timeline: { hour: number; delivered: number; opened: number; clicked: number }[] = Array.from({ length: 48 }, (_, hour) => ({ hour, delivered: 0, opened: 0, clicked: 0 }))
    if (started) {
      const from = new Date(started).getTime()
      const { data: events } = await db.from('campaign_events').select('type, created_at, automatic')
        .eq('campaign_id', campaignId).eq('account_id', accountId).in('type', ['delivered', 'open', 'click']).eq('automatic', false)
        .gte('created_at', new Date(from).toISOString()).lt('created_at', new Date(from + 48 * HOUR).toISOString()).limit(50_000)
      for (const e of (events ?? []) as { type: string; created_at: string }[]) {
        const bucket = timeline[Math.floor((new Date(e.created_at).getTime() - from) / HOUR)]
        if (!bucket) continue
        if (e.type === 'delivered') bucket.delivered += 1
        else if (e.type === 'open') bucket.opened += 1
        else bucket.clicked += 1
      }
    }
    return { failures, timeline }
  })
}
