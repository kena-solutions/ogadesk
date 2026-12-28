// ============================================================
// /api/campaigns - email and SMS campaigns of the workspace.
//
//   GET ?channel=email|sms                → list                         (any member)
//   POST { channel?, name, templateId, audience, permissionConfirmed, mailboxId? | emailSenderId? | senderId?, scheduledAt?, skipBadAddresses? }
//                                         → create and start sending, or park until scheduledAt   (agent+)
//        … with repeat (the "when" of a repeating broadcast) instead: sets up a repeat
// ============================================================

import { CampaignError, createCampaign, startCampaign } from '@/lib/channels/email/campaign'
import { createSmsCampaign } from '@/lib/channels/sms/campaign'
import { createCampaignRepeat, type When } from '@/lib/broadcasts/manage'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { cleanAudience, listCampaigns } from '@/lib/campaigns/queries'
import { parseScheduledAt, scheduleCampaign } from '@/lib/campaigns/schedule'
import { withCampaigns } from '@/lib/campaigns/route-helpers'

export async function GET(request: Request) {
  const channel = new URL(request.url).searchParams.get('channel') === 'sms' ? 'sms' : 'email'
  return withCampaigns('viewer', channel, async (accountId) => ({ campaigns: await listCampaigns(supabaseAdmin(), accountId, channel) }))
}

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { channel?: unknown; name?: unknown; templateId?: unknown; audience?: unknown; permissionConfirmed?: unknown; mailboxId?: unknown; emailSenderId?: unknown; senderId?: unknown; scheduledAt?: unknown; repeat?: When; skipBadAddresses?: unknown } | null
  const channel = body?.channel === 'sms' ? 'sms' : 'email'
  return withCampaigns('agent', channel, async (accountId, userId) => {
    const when = body?.scheduledAt ? parseScheduledAt(body.scheduledAt) : null // checked before anything is saved
    const db = supabaseAdmin()
    const common = {
      name: typeof body?.name === 'string' ? body.name : '',
      audience: cleanAudience(body?.audience),
      permissionConfirmed: body?.permissionConfirmed === true,
    }
    const templateId = typeof body?.templateId === 'string' ? body.templateId : undefined
    if (body?.repeat) {
      return createCampaignRepeat(db, accountId, userId, {
        ...common,
        channel,
        templateId: templateId ?? '',
        senderId: typeof body.senderId === 'string' ? body.senderId : null,
        emailSenderId: typeof body.emailSenderId === 'string' ? body.emailSenderId : null,
        skipBadAddresses: body.skipBadAddresses === true,
        when: body.repeat,
      })
    }
    const { id } =
      channel === 'sms'
        ? await createSmsCampaign(db, accountId, userId, { ...common, templateId: templateId ?? '', senderId: typeof body?.senderId === 'string' && body.senderId ? body.senderId : null })
        : await createCampaign(db, accountId, userId, { ...common, templateId, mailboxId: typeof body?.mailboxId === 'string' && body.mailboxId ? body.mailboxId : null, emailSenderId: typeof body?.emailSenderId === 'string' && body.emailSenderId ? body.emailSenderId : null, skipBadAddresses: body?.skipBadAddresses === true })
    if (when) {
      await scheduleCampaign(db, accountId, id, when)
      return { id, scheduledAt: when.toISOString() }
    }
    try {
      return { id, ...(await startCampaign(db, accountId, id)) }
    } catch (err) {
      // Nothing was sent: the draft is put back; say why (no recipients, ...).
      if (err instanceof CampaignError && err.code === 'not_draft') throw new CampaignError('invalid', err.message)
      throw err
    }
  })
}
