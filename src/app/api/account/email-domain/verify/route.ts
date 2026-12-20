// POST /api/account/email-domain/verify { id } - check the DNS records again. Admin+.

import { rowId, verifyEmailDomain } from '@/lib/channels/email/domains'
import { withEmailProvider } from '@/lib/channels/email/route-helpers'
import { supabaseAdmin } from '@/lib/flows/admin-client'

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { id?: unknown; auto?: unknown } | null
  return withEmailProvider('admin', async ({ accountId, client }) => ({ domain: await verifyEmailDomain(supabaseAdmin(), client, accountId, rowId(body?.id), body?.auto === true) }))
}
