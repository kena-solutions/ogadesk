// ============================================================
// /api/templates/sms
//
//   GET                       → list           (any member)
//   GET ?id=                  → one template   (any member)
//   POST / PATCH { id?, name, body, category?, params?, senderId? } → save and check (admin+)
//   DELETE ?id=               → remove         (admin+)
// ============================================================

import { rowId } from '@/lib/channels/email/domains'
import { withSms } from '@/lib/channels/sms/route-helpers'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { getSmsTemplate, listSmsTemplates, removeSmsTemplate, saveSmsTemplate, SmsTemplateError } from '@/lib/templates/sms-templates'

function id(input: unknown): string {
  try {
    return rowId(input)
  } catch {
    throw new SmsTemplateError('not_found', 404)
  }
}

export async function GET(request: Request) {
  const one = new URL(request.url).searchParams.get('id')
  return withSms('viewer', async (accountId) => {
    if (!one) return { templates: await listSmsTemplates(supabaseAdmin(), accountId) }
    const template = await getSmsTemplate(supabaseAdmin(), accountId, id(one))
    if (!template) throw new SmsTemplateError('not_found', 404)
    return { template }
  }, { read: true })
}

async function save(request: Request, existing: boolean) {
  const body = (await request.json().catch(() => null)) as { id?: unknown; name?: unknown; body?: unknown; category?: unknown; params?: unknown; senderId?: unknown } | null
  return withSms('admin', async (accountId) => ({ template: await saveSmsTemplate(supabaseAdmin(), accountId, existing ? id(body?.id) : null, body ?? {}) }))
}

export const POST = (request: Request) => save(request, false)
export const PATCH = (request: Request) => save(request, true)

export async function DELETE(request: Request) {
  const one = new URL(request.url).searchParams.get('id')
  return withSms('admin', async (accountId) => {
    await removeSmsTemplate(supabaseAdmin(), accountId, id(one))
    return { ok: true }
  })
}
