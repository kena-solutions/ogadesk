// POST /api/assistant/approve (any member): approve or cancel an action the assistant is waiting on.
// Body: { id, approve: boolean }. The action runs as the person, with their role's permissions.
import { NextResponse } from 'next/server'

import { supabaseAdmin } from '@/lib/ai/admin-client'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { decideApproval } from '@/lib/assistant/chat'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function POST(request: Request) {
  try {
    const { userId, accountId, role } = await requireRole('viewer')
    const limit = checkRateLimit(`assistant:${userId}`, RATE_LIMITS.assistantChat)
    if (!limit.success) return rateLimitResponse(limit)
    const body = (await request.json().catch(() => null)) as { id?: unknown; approve?: unknown } | null
    if (typeof body?.id !== 'string' || typeof body.approve !== 'boolean') return NextResponse.json({ error: 'id and approve are required.' }, { status: 400 })
    const result = await decideApproval(supabaseAdmin(), { id: body.id, userId, accountId, role, approve: body.approve })
    return NextResponse.json(result)
  } catch (err) {
    return toErrorResponse(err)
  }
}
