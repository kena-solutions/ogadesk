// GET → one campaign with its results (any member).

import { EmailDomainError, rowId } from '@/lib/channels/email/domains'
import { withEmail } from '@/lib/channels/email/route-helpers'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { getCampaign } from '@/lib/campaigns/queries'

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return withEmail('viewer', async (accountId) => {
    const campaign = await getCampaign(supabaseAdmin(), accountId, rowId(id))
    if (!campaign) throw new EmailDomainError('not_found', 404)
    return { campaign }
  })
}
