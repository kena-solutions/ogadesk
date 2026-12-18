// POST /api/account/email-domain/verify - check the DNS records again. Admin+.

import { verifyEmailDomain } from '@/lib/channels/email/domains'
import { withEmailProvider } from '@/lib/channels/email/route-helpers'
import { supabaseAdmin } from '@/lib/flows/admin-client'

export async function POST() {
  return withEmailProvider('admin', ({ accountId, client }) => verifyEmailDomain(supabaseAdmin(), client, accountId))
}
