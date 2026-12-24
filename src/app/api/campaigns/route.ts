// ============================================================
// /api/campaigns - email campaigns of the workspace.
//
//   GET                                   → list                         (any member)
//   POST { name, templateId, audience, permissionConfirmed, mailboxId? } → create and start sending (agent+)
// ============================================================

import { CampaignError, createCampaign, startCampaign } from '@/lib/channels/email/campaign'
import { EmailDomainError } from '@/lib/channels/email/domains'
import { withEmail } from '@/lib/channels/email/route-helpers'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { cleanAudience, listCampaigns } from '@/lib/campaigns/queries'

const STATUS: Record<CampaignError['code'], number> = { invalid: 400, not_found: 404, no_mailbox: 400, no_recipients: 409, not_draft: 409 }

export async function GET() {
  return withEmail('viewer', async (accountId) => ({ campaigns: await listCampaigns(supabaseAdmin(), accountId) }))
}

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { name?: unknown; templateId?: unknown; audience?: unknown; permissionConfirmed?: unknown; mailboxId?: unknown } | null
  return withEmail('agent', async (accountId, userId) => {
    const db = supabaseAdmin()
    try {
      const { id } = await createCampaign(db, accountId, userId, {
        name: typeof body?.name === 'string' ? body.name : '',
        templateId: typeof body?.templateId === 'string' ? body.templateId : undefined,
        audience: cleanAudience(body?.audience),
        permissionConfirmed: body?.permissionConfirmed === true,
        mailboxId: typeof body?.mailboxId === 'string' && body.mailboxId ? body.mailboxId : null,
      })
      return { id, ...(await startCampaign(db, accountId, id)) }
    } catch (err) {
      // The shared guard answers with the email codes; map this engine's own errors onto them.
      if (err instanceof CampaignError) throw new EmailDomainError(err.code === 'not_draft' ? 'invalid' : err.code, STATUS[err.code])
      throw err
    }
  })
}
