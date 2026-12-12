import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { addContactTagAndDispatch } from '@/lib/contacts/tag-events'
import { ContactTagWriteError } from '@/lib/contacts/tag-write'

const DEFAULT_COLOR = '#6366f1'

/** POST /api/tag-suggestions/[id] (agent+): `{ action: 'accept' | 'dismiss' }`. Accepting adds the tag to the contact. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { supabase, accountId, userId } = await requireRole('agent')
    const { id } = await params
    const body = (await request.json().catch(() => null)) as { action?: unknown } | null
    const action = body?.action
    if (action !== 'accept' && action !== 'dismiss') return NextResponse.json({ error: 'action must be accept or dismiss' }, { status: 400 })

    const { data } = await supabase
      .from('conversation_tag_suggestions')
      .select('id, contact_id, tag_id, proposed_name, status')
      .eq('id', id)
      .eq('account_id', accountId)
      .maybeSingle()
    const s = data as { id: string; contact_id: string; tag_id: string | null; proposed_name: string | null; status: string } | null
    if (!s) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    if (s.status !== 'pending') return NextResponse.json({ ok: true, status: s.status })

    let tagId = s.tag_id
    if (action === 'accept') {
      if (!tagId && s.proposed_name) {
        // A proposed new tag: reuse one with the same name if it appeared meanwhile, otherwise create it now.
        const { data: existing } = await supabase.from('tags').select('id').eq('account_id', accountId).ilike('name', s.proposed_name).limit(1).maybeSingle()
        tagId = (existing as { id: string } | null)?.id ?? null
        if (!tagId) {
          const { data: created, error } = await supabase.from('tags')
            .insert({ account_id: accountId, user_id: userId, name: s.proposed_name, color: DEFAULT_COLOR }).select('id').single()
          if (error || !created) return NextResponse.json({ error: 'Could not create the tag' }, { status: 500 })
          tagId = (created as { id: string }).id
        }
      }
      if (!tagId) return NextResponse.json({ error: 'Tag not found' }, { status: 404 })
      await addContactTagAndDispatch({ db: supabase, accountId, contactId: s.contact_id, tagId })
    }

    const status = action === 'accept' ? 'accepted' : 'dismissed'
    await supabase.from('conversation_tag_suggestions')
      .update({ status, decided_at: new Date().toISOString(), decided_by: userId }).eq('id', s.id)
    return NextResponse.json({ ok: true, status })
  } catch (error) {
    if (error instanceof ContactTagWriteError) return NextResponse.json({ error: error.message }, { status: error.status })
    return toErrorResponse(error)
  }
}
