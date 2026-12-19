// ============================================================
// /api/account/email-domain - the workspace's sending domains.
//
//   GET             → { domains, senders, mailboxes } (any member)
//   POST { domain } → add one                (admin+)
//   DELETE ?id=     → remove one             (admin+)
// ============================================================

import { NextResponse } from 'next/server'

import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { addEmailDomain, listEmailDomains, removeEmailDomain, rowId } from '@/lib/channels/email/domains'
import { listEmailMailboxes } from '@/lib/channels/email/mailboxes'
import { withEmailProvider } from '@/lib/channels/email/route-helpers'
import { listEmailSenders } from '@/lib/channels/email/senders'
import { supabaseAdmin } from '@/lib/flows/admin-client'

export async function GET() {
  try {
    const { accountId } = await getCurrentAccount()
    const db = supabaseAdmin()
    const [domains, senders, mailboxes] = await Promise.all([listEmailDomains(db, accountId), listEmailSenders(db, accountId), listEmailMailboxes(db, accountId)])
    return NextResponse.json({ domains, senders, mailboxes })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { domain?: unknown } | null
  return withEmailProvider('admin', async ({ accountId, client }) => ({ domain: await addEmailDomain(supabaseAdmin(), client, accountId, body?.domain) }))
}

export async function DELETE(request: Request) {
  const id = new URL(request.url).searchParams.get('id')
  return withEmailProvider('admin', async ({ accountId, client }) => {
    await removeEmailDomain(supabaseAdmin(), client, accountId, rowId(id))
    return { ok: true }
  })
}
