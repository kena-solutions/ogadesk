import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import type { AccountRole } from '@/lib/auth/roles'
import { channelState } from '@/lib/channels/access'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'

import { EmailDomainError } from './domains'
import { platformPostShiba, type PostShibaClient } from './postshiba'

/** Shared guard for the email-domain writes: role, rate limit, the email channel, and a configured provider. */
export async function withEmailProvider(
  role: AccountRole,
  run: (ctx: { accountId: string; client: PostShibaClient }) => Promise<unknown>,
): Promise<Response> {
  try {
    const { accountId, userId } = await requireRole(role)
    const limit = checkRateLimit(`email-domain:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)
    const db = supabaseAdmin()
    if (!(await channelState(db, accountId)).visible.includes('email')) {
      return NextResponse.json({ error: 'unavailable' }, { status: 403 })
    }
    const client = await platformPostShiba(db)
    if (!client) return NextResponse.json({ error: 'not_configured' }, { status: 503 })
    return NextResponse.json({ domain: await run({ accountId, client }) })
  } catch (err) {
    if (err instanceof EmailDomainError) return NextResponse.json({ error: err.code }, { status: err.status })
    return toErrorResponse(err)
  }
}
