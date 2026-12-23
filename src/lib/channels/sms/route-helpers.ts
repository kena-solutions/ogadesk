import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import type { AccountRole } from '@/lib/auth/roles'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { metaValue } from '@/lib/platform-config'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { SmsTemplateError } from '@/lib/templates/sms-templates'

/** Is SMS offered at all? The platform admin's switch (admin console → Platform settings → SMS). */
export async function smsOffered(): Promise<boolean> {
  return (await metaValue('SMS_ENABLED', supabaseAdmin()).catch(() => undefined)) === 'on'
}

/** Shared guard for the SMS routes: role, rate limit and the platform switch. */
export async function withSms(role: AccountRole, run: (accountId: string, userId: string) => Promise<object>): Promise<Response> {
  try {
    const { accountId, userId } = await requireRole(role)
    const limit = checkRateLimit(`sms-templates:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)
    if (!(await smsOffered())) return NextResponse.json({ error: 'unavailable' }, { status: 403 })
    return NextResponse.json(await run(accountId, userId))
  } catch (err) {
    if (err instanceof SmsTemplateError) return NextResponse.json({ error: err.code }, { status: err.status })
    return toErrorResponse(err)
  }
}
