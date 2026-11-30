// GET /api/integrations/status-contacts?kind=appointment|payment&value=Accepted
// The contacts whose appointment / payment status is `value` (ids only, newest first, capped). The Inbox list uses it to
// keep only the conversations of those contacts; the Contacts page filters through the normal contact filter instead.

import { NextResponse } from 'next/server'

import { getCurrentAccount } from '@/lib/auth/account'
import { integrationError } from '@/lib/integrations/http'
import { STATUS_FILTERS } from '@/lib/integrations/status-filters'

const CAP = 2000

export async function GET(request: Request) {
  try {
    const ctx = await getCurrentAccount()
    const url = new URL(request.url)
    const def = STATUS_FILTERS.find((f) => f.kind === url.searchParams.get('kind'))
    const value = url.searchParams.get('value') ?? ''
    if (!def || !def.values.includes(value)) return NextResponse.json({ error: 'Unknown filter' }, { status: 400 })
    const { data: field } = await ctx.supabase.from('custom_fields').select('id').eq('account_id', ctx.accountId).eq('key', def.fieldKey).is('table_id', null).is('archived_at', null).maybeSingle()
    if (!field) return NextResponse.json({ ids: [] })
    const { data } = await ctx.supabase.from('contact_custom_values').select('contact_id').eq('custom_field_id', field.id as string).eq('value', value).limit(CAP)
    return NextResponse.json({ ids: (data ?? []).map((r) => r.contact_id as string) })
  } catch (err) {
    return integrationError(err, 'GET /api/integrations/status-contacts')
  }
}
