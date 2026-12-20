// ============================================================
// /api/account/email-domain/mailboxes - addresses that receive mail into the inbox.
//
//   POST { domainId, localPart, subdomain? } → add          (admin+)
//   PATCH { id }                             → check the MX (admin+)
//   DELETE ?id=                              → remove       (admin+)
// ============================================================

import { rowId } from '@/lib/channels/email/domains'
import { addEmailMailbox, removeEmailMailbox, verifyEmailMailbox } from '@/lib/channels/email/mailboxes'
import { withEmailProvider } from '@/lib/channels/email/route-helpers'
import { supabaseAdmin } from '@/lib/flows/admin-client'

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { domainId?: unknown; localPart?: unknown; subdomain?: unknown } | null
  return withEmailProvider('admin', async ({ accountId, client }) => ({
    mailbox: await addEmailMailbox(supabaseAdmin(), client, accountId, rowId(body?.domainId), { localPart: body?.localPart, subdomain: body?.subdomain }),
  }))
}

export async function PATCH(request: Request) {
  const body = (await request.json().catch(() => null)) as { id?: unknown; auto?: unknown } | null
  return withEmailProvider('admin', async ({ accountId, client }) => ({ mailbox: await verifyEmailMailbox(supabaseAdmin(), client, accountId, rowId(body?.id), body?.auto === true) }))
}

export async function DELETE(request: Request) {
  const id = new URL(request.url).searchParams.get('id')
  return withEmailProvider('admin', async ({ accountId, client }) => {
    await removeEmailMailbox(supabaseAdmin(), client, accountId, rowId(id))
    return { ok: true }
  })
}
