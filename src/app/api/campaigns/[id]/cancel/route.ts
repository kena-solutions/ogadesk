// POST → stop a campaign that is still sending (agent+). Email and SMS.

import { cancelCampaign } from '@/lib/channels/email/campaign'
import { rowId } from '@/lib/channels/email/domains'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { withCampaigns } from '@/lib/campaigns/route-helpers'

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return withCampaigns('agent', 'any', async (accountId) => cancelCampaign(supabaseAdmin(), accountId, rowId(id)))
}
