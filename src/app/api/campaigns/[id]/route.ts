// GET → one campaign with its results (any member).

import { CampaignError } from '@/lib/channels/email/campaign'
import { rowId } from '@/lib/channels/email/domains'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { getCampaign } from '@/lib/campaigns/queries'
import { withCampaigns } from '@/lib/campaigns/route-helpers'

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return withCampaigns('viewer', 'any', async (accountId) => {
    const campaign = await getCampaign(supabaseAdmin(), accountId, rowId(id))
    if (!campaign) throw new CampaignError('not_found', 'Campaign not found.')
    return { campaign }
  })
}
