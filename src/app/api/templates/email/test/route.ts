// POST { id } → sends the template to the signed-in person's own address (admin+, 5 a day per business).

import { rowId, EmailDomainError } from '@/lib/channels/email/domains'
import { withEmail } from '@/lib/channels/email/route-helpers'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { sendTestEmail } from '@/lib/templates/email-test'

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { id?: unknown } | null
  return withEmail('admin', async (accountId, userId) => {
    const db = supabaseAdmin()
    const { data } = await db.auth.admin.getUserById(userId)
    const to = data.user?.email
    if (!to) throw new EmailDomainError('invalid', 400)
    return sendTestEmail(db, accountId, rowId(body?.id), to)
  })
}
