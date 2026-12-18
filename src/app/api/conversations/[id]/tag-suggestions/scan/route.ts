import { NextResponse } from 'next/server'

import { supabaseAdmin } from '@/lib/ai/admin-client'
import { runAutoTag } from '@/lib/ai/auto-tag'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'

/** POST /api/conversations/[id]/tag-suggestions/scan (agent+): look at this chat now ("Suggest tags" in the tag menu). */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { supabase, accountId, userId } = await requireRole('agent')
    const { id } = await params
    const limit = checkRateLimit(`ai-auto-tag:${userId}`, RATE_LIMITS.aiDraft)
    if (!limit.success) return rateLimitResponse(limit)
    // The caller must be able to see this chat (RLS), then the scan runs with the service client.
    const { data: conv } = await supabase.from('conversations').select('id').eq('id', id).eq('account_id', accountId).maybeSingle()
    if (!conv) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const r = await runAutoTag(supabaseAdmin(), id, { manual: true })
    return NextResponse.json({ status: r.status, reason: r.reason ?? null, applied: r.applied, suggested: r.suggested, summary: r.summary ?? false, promises: r.promises ?? 0 })
  } catch (error) {
    return toErrorResponse(error)
  }
}
