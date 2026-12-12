// GET /api/integrations/contact-records?contact_id=… - that contact's appointments and payments (contact panel).

import { NextResponse } from 'next/server'

import { requireRole } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { contactRecords } from '@/lib/integrations/contact-records'
import { integrationError } from '@/lib/integrations/http'

export async function GET(request: Request) {
  try {
    const ctx = await requireRole('agent')
    const contactId = new URL(request.url).searchParams.get('contact_id') ?? ''
    if (!/^[0-9a-f-]{36}$/i.test(contactId)) return NextResponse.json({ error: 'contact_id is required' }, { status: 400 })
    const db = supabaseAdmin()
    // The contact must belong to this workspace. Checked alongside the lookup (not before it) to save a round trip;
    // the records are only returned if the check passes.
    const [{ data: c }, records] = await Promise.all([
      ctx.supabase.from('contacts').select('id').eq('id', contactId).eq('account_id', ctx.accountId).maybeSingle(),
      contactRecords(db, ctx.accountId, contactId),
    ])
    if (!c) return NextResponse.json({ appointments: [], payments: [] })
    return NextResponse.json(records, { headers: { 'Cache-Control': 'private, max-age=0' } })
  } catch (err) {
    return integrationError(err, 'GET /api/integrations/contact-records')
  }
}
