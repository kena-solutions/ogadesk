// ============================================================
// /api/account/email-domain/senders - addresses on a connected domain.
//
//   POST { domainId, localPart, name } → add    (admin+)
//   PATCH { id, ...same }              → edit   (admin+)
//   DELETE ?id=                        → remove (admin+)
// ============================================================

import { rowId } from '@/lib/channels/email/domains'
import { withEmail } from '@/lib/channels/email/route-helpers'
import { addEmailSender, removeEmailSender, updateEmailSender } from '@/lib/channels/email/senders'
import { supabaseAdmin } from '@/lib/flows/admin-client'

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { domainId?: unknown; localPart?: unknown; name?: unknown } | null
  return withEmail('admin', async (accountId) => ({
    sender: await addEmailSender(supabaseAdmin(), accountId, rowId(body?.domainId), { localPart: body?.localPart, name: body?.name }),
  }))
}

export async function PATCH(request: Request) {
  const body = (await request.json().catch(() => null)) as { id?: unknown; domainId?: unknown; localPart?: unknown; name?: unknown } | null
  return withEmail('admin', async (accountId) => ({
    sender: await updateEmailSender(supabaseAdmin(), accountId, rowId(body?.id), rowId(body?.domainId), { localPart: body?.localPart, name: body?.name }),
  }))
}

export async function DELETE(request: Request) {
  const id = new URL(request.url).searchParams.get('id')
  return withEmail('admin', async (accountId) => {
    await removeEmailSender(supabaseAdmin(), accountId, rowId(id))
    return { ok: true }
  })
}
