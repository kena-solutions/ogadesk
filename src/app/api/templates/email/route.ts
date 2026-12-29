// ============================================================
// /api/templates/email
//
//   GET                       → list           (any member)
//   GET ?view=welcome         → ready ones with their text and variables, for a form's welcome message
//   GET ?id=                  → one template   (any member)
//   POST / PATCH { id?, name, subject, html, editor, preview_text, mailbox_id, email_sender_id, sender_name } → save and check (admin+)
//   DELETE ?id=               → remove         (admin+)
// ============================================================

import { EmailDomainError, rowId } from '@/lib/channels/email/domains'
import { withEmail } from '@/lib/channels/email/route-helpers'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { getEmailTemplate, listEmailTemplates, listWelcomeEmailTemplates, removeEmailTemplate, saveEmailTemplate, type EmailTemplateInput } from '@/lib/templates/email-templates'

export async function GET(request: Request) {
  const query = new URL(request.url).searchParams
  const one = query.get('id')
  return withEmail('viewer', async (accountId) => {
    if (query.get('view') === 'welcome') return { templates: await listWelcomeEmailTemplates(supabaseAdmin(), accountId) }
    if (!one) return { templates: await listEmailTemplates(supabaseAdmin(), accountId) }
    const template = await getEmailTemplate(supabaseAdmin(), accountId, rowId(one))
    if (!template) throw new EmailDomainError('not_found', 404)
    return { template }
  }, { read: true })
}

async function save(request: Request, existing: boolean) {
  const body = (await request.json().catch(() => null)) as (EmailTemplateInput & { id?: unknown }) | null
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
