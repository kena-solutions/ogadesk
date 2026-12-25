// GET ?status=&limit=&offset= → who a campaign went to, one row each, with what happened (any member).

import { CampaignError } from '@/lib/channels/email/campaign'
import { rowId } from '@/lib/channels/email/domains'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { withCampaigns } from '@/lib/campaigns/route-helpers'

const STATUSES = ['pending', 'sent', 'delivered', 'failed', 'skipped']

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const q = new URL(request.url).searchParams
  const status = STATUSES.includes(q.get('status') ?? '') ? q.get('status')! : null
  const limit = Math.min(Math.max(Number(q.get('limit')) || 50, 1), 1000)
  const offset = Math.max(Number(q.get('offset')) || 0, 0)
  return withCampaigns('viewer', 'any', async (accountId) => {
    const db = supabaseAdmin()
    const campaignId = rowId(id)
    const { data: camp } = await db.from('campaigns').select('id').eq('id', campaignId).eq('account_id', accountId).maybeSingle()
    if (!camp) throw new CampaignError('not_found', 'Campaign not found.')
    let query = db.from('campaign_recipients')
      .select('id, status, skip_reason, error, sent_at, delivered_at, parts, cost_amount, cost_currency, contact:contacts(id, name, email, phone)', { count: 'exact' })
      .eq('campaign_id', campaignId).eq('account_id', accountId)
    if (status) query = query.eq('status', status)
    const { data, count, error } = await query.order('id').range(offset, offset + limit - 1)
    if (error) throw new Error(`Could not read the people: ${error.message}`)
    return { rows: data ?? [], total: count ?? 0 }
  })
}
