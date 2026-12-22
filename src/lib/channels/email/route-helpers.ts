import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import type { AccountRole } from '@/lib/auth/roles'
import { channelState } from '@/lib/channels/access'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'

import { EmailDomainError } from './domains'
import { platformPostShiba, type PostShibaClient } from './postshiba'

/** Shared guard for the email writes: role, rate limit and the email channel. */
export async function withEmail(role: AccountRole, run: (accountId: string, userId: string) => Promise<object>): Promise<Response> {
  try {
    const { accountId, userId } = await requireRole(role)
    const limit = checkRateLimit(`email-domain:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)
    if (!(await channelState(supabaseAdmin(), accountId)).visible.includes('email')) {
      return NextResponse.json({ error: 'unavailable' }, { status: 403 })
    }
    return NextResponse.json(await run(accountId, userId))
  } catch (err) {
    if (err instanceof EmailDomainError) return NextResponse.json({ error: err.code }, { status: err.status })
    if (err instanceof NotConfiguredError) return NextResponse.json({ error: 'not_configured' }, { status: 503 })
    return toErrorResponse(err)
  }
}

class NotConfiguredError extends Error {}

/** The same guard, plus a configured provider. */
export function withEmailProvider(role: AccountRole, run: (ctx: { accountId: string; userId: string; client: PostShibaClient }) => Promise<object>): Promise<Response> {
  return withEmail(role, async (accountId, userId) => {
    const client = await platformPostShiba(supabaseAdmin())
    if (!client) throw new NotConfiguredError()
    return run({ accountId, userId, client })
  })
}
