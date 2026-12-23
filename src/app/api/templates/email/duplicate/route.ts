import { rowId } from '@/lib/channels/email/domains'
import { withEmail } from '@/lib/channels/email/route-helpers'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { duplicateEmailTemplate } from '@/lib/templates/email-templates'

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { id?: unknown } | null
  return withEmail('admin', async (accountId) => ({ template: await duplicateEmailTemplate(supabaseAdmin(), accountId, rowId(body?.id)) }))
}
