// GET /api/assistant/status (any member): the assistant's name and this workspace's remaining assistant credits.
import { NextResponse } from 'next/server'

import { getAssistantName } from '@/lib/ai/assistant-name'
import { requireRole, toErrorResponse } from '@/lib/auth/account'

export const dynamic = 'force-dynamic'

export async function GET() {
  try {
    const { supabase, accountId } = await requireRole('viewer')
    const [name, credit] = await Promise.all([getAssistantName(), supabase.rpc('assistant_credit_status', { p_account: accountId })])
    const c = (credit.data ?? null) as { allowed?: boolean; used?: number; limit?: number | null; remaining?: number | null; trial?: boolean } | null
    return NextResponse.json({
      name,
      credits: c ? { allowed: c.allowed !== false, used: c.used ?? 0, limit: c.limit ?? null, remaining: c.remaining ?? null, trial: Boolean(c.trial) } : null,
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}
