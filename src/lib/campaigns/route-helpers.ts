import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import type { AccountRole } from '@/lib/auth/roles'
import { FeatureLockedError } from '@/lib/billing/entitlements'
import { scheduleErrorResponse } from '@/lib/broadcasts/http'
import { ScheduleError } from '@/lib/broadcasts/manage'
import { channelState } from '@/lib/channels/access'
import { CampaignError } from '@/lib/channels/email/campaign'
import { EmailDomainError } from '@/lib/channels/email/domains'
import { smsAccess } from '@/lib/channels/sms/access'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'

export const CAMPAIGN_STATUS: Record<CampaignError['code'], number> = { invalid: 400, not_found: 404, no_mailbox: 400, no_sender: 400, no_recipients: 409, not_draft: 409, invalid_schedule: 400 }

/** Guard for the campaign routes: role, rate limit, and the channel(s) the workspace can use. 'any' = email or SMS. */
export async function withCampaigns(
  role: AccountRole,
  channel: 'email' | 'sms' | 'any',
  run: (accountId: string, userId: string) => Promise<object>,
): Promise<Response> {
  try {
    const { accountId, userId } = await requireRole(role)
    const limit = checkRateLimit(`campaigns:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)
    const db = supabaseAdmin()
    const email = channel !== 'sms' && (await channelState(db, accountId)).visible.includes('email')
    const sms = channel !== 'email' && (await smsAccess(db, accountId)).enabled
    if (!email && !sms) return NextResponse.json({ error: 'unavailable' }, { status: 403 })
    return NextResponse.json(await run(accountId, userId))
  } catch (err) {
    if (err instanceof CampaignError) return NextResponse.json({ error: err.code }, { status: CAMPAIGN_STATUS[err.code] })
    if (err instanceof ScheduleError || err instanceof FeatureLockedError) return scheduleErrorResponse(err)
    if (err instanceof EmailDomainError) return NextResponse.json({ error: err.code }, { status: err.status })
    return toErrorResponse(err)
  }
}
