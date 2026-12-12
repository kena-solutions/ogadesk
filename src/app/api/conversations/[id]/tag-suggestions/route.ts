import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'

interface Row {
  id: string
  tag_id: string | null
  proposed_name: string | null
  reason: string
  confidence: number
  status: 'pending' | 'auto_applied'
  tags: { name: string; color: string | null } | null
}

/** GET /api/conversations/[id]/tag-suggestions (viewer+): tags waiting for a click, and tags added automatically. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { supabase, accountId } = await requireRole('viewer')
    const { id } = await params
    const { data, error } = await supabase
      .from('conversation_tag_suggestions')
      .select('id, tag_id, proposed_name, reason, confidence, status, tags(name, color)')
      .eq('account_id', accountId)
      .eq('conversation_id', id)
      .in('status', ['pending', 'auto_applied'])
      .order('confidence', { ascending: false })
      .limit(10)
    if (error) return NextResponse.json({ suggestions: [] })
    const suggestions = ((data ?? []) as unknown as Row[]).map((r) => ({
      id: r.id,
      tag_id: r.tag_id,
      name: r.tags?.name ?? r.proposed_name ?? '',
      color: r.tags?.color ?? null,
      reason: r.reason,
      status: r.status,
      is_new: r.tag_id === null,
    })).filter((s) => s.name)
    return NextResponse.json({ suggestions })
  } catch (error) {
    return toErrorResponse(error)
  }
}
