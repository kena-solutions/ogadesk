// ============================================================
// /api/account/email-domain/templates
//
//   GET                              → list              (any member)
//   POST / PATCH { id?, name, subject, body } → save and check (admin+)
//   DELETE ?id=                      → remove            (admin+)
// ============================================================

import { rowId } from '@/lib/channels/email/domains'
import { withEmail } from '@/lib/channels/email/route-helpers'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { listEmailTemplates, removeEmailTemplate, saveEmailTemplate } from '@/lib/templates/email-templates'

export async function GET() {
  return withEmail('viewer', async (accountId) => ({ templates: await listEmailTemplates(supabaseAdmin(), accountId) }))
}

async function save(request: Request, existing: boolean) {
  const body = (await request.json().catch(() => null)) as { id?: unknown; name?: unknown; subject?: unknown; body?: unknown } | null
  return withEmail('admin', async (accountId) => ({ template: await saveEmailTemplate(supabaseAdmin(), accountId, existing ? rowId(body?.id) : null, body ?? {}) }))
}

export const POST = (request: Request) => save(request, false)
export const PATCH = (request: Request) => save(request, true)

export async function DELETE(request: Request) {
  const id = new URL(request.url).searchParams.get('id')
  return withEmail('admin', async (accountId) => {
    await removeEmailTemplate(supabaseAdmin(), accountId, rowId(id))
    return { ok: true }
  })
}
