import { NextResponse } from 'next/server'

import { supabaseAdmin } from '@/lib/ai/admin-client'
import { runAutoTag } from '@/lib/ai/auto-tag'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'

/** POST /api/contacts/[id]/summary (agent+): summarize this customer from their latest chat now (also saves tags and promises it finds). */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { supabase, accountId, userId } = await requireRole('agent')
    const { id } = await params
    const limit = checkRateLimit(`ai-summary:${userId}`, RATE_LIMITS.aiDraft)
    if (!limit.success) return rateLimitResponse(limit)
    // The caller must be able to see the contact's chat (RLS), then the scan runs with the service client.
    const { data: conv } = await supabase
      .from('conversations')
      .select('id')
      .eq('account_id', accountId)
      .eq('contact_id', id)
      .order('last_message_at', { ascending: false, nullsFirst: false })
      .limit(1)
      .maybeSingle()
    if (!conv) return NextResponse.json({ status: 'skipped', reason: 'nothing_to_read' })
    const r = await runAutoTag(supabaseAdmin(), (conv as { id: string }).id, { manual: true })
    return NextResponse.json({ status: r.status, reason: r.reason ?? null, summary: r.summary ?? false, promises: r.promises ?? 0 })
  } catch (error) {
    return toErrorResponse(error)
  }
}
