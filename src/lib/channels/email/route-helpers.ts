import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import type { AccountRole } from '@/lib/auth/roles'
import { channelState } from '@/lib/channels/access'
import { cachedGate } from '@/lib/channels/gate-cache'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'

import { EmailDomainError } from './domains'
import { platformPostShiba, type PostShibaClient } from './postshiba'

/**
 * Shared guard for the email routes: role, rate limit and the email channel. A read (`read: true`) starts at the same
 * time as the channel check instead of after it, and its answer is dropped when the channel is off.
 */
export async function withEmail(role: AccountRole, run: (accountId: string, userId: string) => Promise<object>, opts: { read?: boolean } = {}): Promise<Response> {
  try {
    const { accountId, userId } = await requireRole(role)
    const limit = checkRateLimit(`email-domain:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)
    const open = cachedGate(`email:${accountId}`, async () => (await channelState(supabaseAdmin(), accountId)).visible.includes('email'))
    if (opts.read) {
      const data = run(accountId, userId).then((value) => ({ value }), (error: unknown) => ({ error }))
      const [visible, out] = await Promise.all([open, data])
      if (!visible) return NextResponse.json({ error: 'unavailable' }, { status: 403 })
      if ('error' in out) throw out.error
      return NextResponse.json(out.value)
    }
    if (!(await open)) return NextResponse.json({ error: 'unavailable' }, { status: 403 })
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
