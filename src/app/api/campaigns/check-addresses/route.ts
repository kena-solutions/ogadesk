// ============================================================
// /api/campaigns/check-addresses - POST { audience }
//   → { total, problems: { format, typo, no_mail, disposable }, roles, examples }   (agent+)
// Looks at the email addresses a campaign would go to. Nothing is changed or sent.
// ============================================================

import { resolveAudienceContacts } from '@/lib/broadcast-audience'
import { cleanAudience } from '@/lib/campaigns/queries'
import { withCampaigns } from '@/lib/campaigns/route-helpers'
import { skipReason } from '@/lib/campaigns/unsubscribe'
import { audienceReport } from '@/lib/channels/email/address-report'
import { supabaseAdmin } from '@/lib/flows/admin-client'

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { audience?: unknown } | null
  return withCampaigns('agent', 'email', async (accountId) => {
    const contacts = await resolveAudienceContacts(supabaseAdmin(), cleanAudience(body?.audience), async () => [], { accountId })
    return audienceReport(contacts.filter((c) => !skipReason(c, 'email')).map((c) => c.email!.trim()))
  })
}
