import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import type { AccountRole } from '@/lib/auth/roles'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { cachedGate } from '@/lib/channels/gate-cache'
import { smsAccess } from '@/lib/channels/sms/access'
import { SmsTemplateError } from '@/lib/templates/sms-templates'

/** Shared guard for the SMS routes: role, rate limit and the platform switch. A read starts with the check, not after it. */
export async function withSms(role: AccountRole, run: (accountId: string, userId: string) => Promise<object>, opts: { read?: boolean } = {}): Promise<Response> {
  try {
    const { accountId, userId } = await requireRole(role)
    const limit = checkRateLimit(`sms-templates:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)
    const open = cachedGate(`sms:${accountId}`, async () => (await smsAccess(supabaseAdmin(), accountId)).enabled)
    if (opts.read) {
      const data = run(accountId, userId).then((value) => ({ value }), (error: unknown) => ({ error }))
      const [enabled, out] = await Promise.all([open, data])
      if (!enabled) return NextResponse.json({ error: 'unavailable' }, { status: 403 })
      if ('error' in out) throw out.error
      return NextResponse.json(out.value)
    }
    if (!(await open)) return NextResponse.json({ error: 'unavailable' }, { status: 403 })
    return NextResponse.json(await run(accountId, userId))
  } catch (err) {
    if (err instanceof SmsTemplateError) return NextResponse.json({ error: err.code }, { status: err.status })
    return toErrorResponse(err)
  }
}
