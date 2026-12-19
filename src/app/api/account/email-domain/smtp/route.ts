// ============================================================
// /api/account/email-domain/smtp - the workspace's SMTP login.
//
//   GET    → host, port and the login's username  (admin+)
//   POST   → create; the password is returned once (admin+)
//   DELETE → switch it off and forget it           (admin+)
// ============================================================

import { withEmail, withEmailProvider } from '@/lib/channels/email/route-helpers'
import { createSmtp, getSmtp, removeSmtp } from '@/lib/channels/email/smtp'
import { supabaseAdmin } from '@/lib/flows/admin-client'

export async function GET() {
  return withEmail('admin', (accountId) => getSmtp(supabaseAdmin(), accountId))
}

export async function POST() {
  return withEmailProvider('admin', ({ accountId, client }) => createSmtp(supabaseAdmin(), client, accountId))
}

export async function DELETE() {
  return withEmailProvider('admin', async ({ accountId, client }) => {
    await removeSmtp(supabaseAdmin(), client, accountId)
    return { ok: true }
  })
}
