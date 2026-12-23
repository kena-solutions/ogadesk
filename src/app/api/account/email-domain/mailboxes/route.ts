// ============================================================
// /api/account/email-domain/mailboxes - addresses that receive mail into the inbox.
//
//   POST { domainId, localPart, subdomain? } → add          (admin+)
//   PATCH { id }                             → check the MX (admin+)
//   PUT { id, localPart }                    → rename the part before the @ (new inbox, same row)     (admin+)
//   PUT { id, senderName }                   → the name on this mailbox's replies (empty clears it)  (admin+)
//   PUT { id, add: [emails] | remove: email } → also forward a copy to these (each gets a link) / stop one (admin+)
//   DELETE ?id=                              → remove       (admin+)
// ============================================================

import { rowId } from '@/lib/channels/email/domains'
import { addForwards, removeForward } from '@/lib/channels/email/forward'
import { addEmailMailbox, removeEmailMailbox, renameEmailMailbox, setMailboxSenderName, verifyEmailMailbox } from '@/lib/channels/email/mailboxes'
import { withEmail, withEmailProvider } from '@/lib/channels/email/route-helpers'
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

export async function PUT(request: Request) {
  const body = (await request.json().catch(() => null)) as { id?: unknown; add?: unknown; remove?: unknown; senderName?: unknown; localPart?: unknown } | null
  // Renaming makes a new inbox at the provider, so it needs the client; the rest only need the database.
  if (body?.localPart !== undefined) {
    return withEmailProvider('admin', async ({ accountId, client }) => ({ mailbox: await renameEmailMailbox(supabaseAdmin(), client, accountId, rowId(body.id), body.localPart) }))
  }
  return withEmail('admin', async (accountId, userId) => {
    const id = rowId(body?.id)
    if (body?.senderName !== undefined) return { sender_name: await setMailboxSenderName(supabaseAdmin(), accountId, id, body.senderName) }
    if (body?.remove !== undefined) await removeForward(supabaseAdmin(), accountId, id, body.remove)
    else await addForwards(supabaseAdmin(), accountId, userId, id, body?.add)
    return { ok: true }
  })
}

export async function DELETE(request: Request) {
  const id = new URL(request.url).searchParams.get('id')
  return withEmailProvider('admin', async ({ accountId, client }) => {
    await removeEmailMailbox(supabaseAdmin(), client, accountId, rowId(id))
    return { ok: true }
  })
}
