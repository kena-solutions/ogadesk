// POST /api/templates/sms/duplicate { id } → a copy under a free name (admin+)

import { rowId } from '@/lib/channels/email/domains'
import { withSms } from '@/lib/channels/sms/route-helpers'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { duplicateSmsTemplate, SmsTemplateError } from '@/lib/templates/sms-templates'

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { id?: unknown } | null
  return withSms('admin', async (accountId) => {
    let id: string
    try {
      id = rowId(body?.id)
    } catch {
      throw new SmsTemplateError('not_found', 404)
    }
    return { template: await duplicateSmsTemplate(supabaseAdmin(), accountId, id) }
  })
}
