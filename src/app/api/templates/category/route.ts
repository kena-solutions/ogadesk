// ============================================================
// POST /api/templates/category   (admin+)
//
//   { channel: 'email' | 'sms', ids: string[], category: 'transactional' | 'marketing' } → { updated }
//
// Changes only the label of up to 100 templates of this workspace. It does not re-run the safety check
// or drop an approval: the wording did not change.
// ============================================================

import { NextResponse } from 'next/server'

import { withEmail } from '@/lib/channels/email/route-helpers'
import { withSms } from '@/lib/channels/sms/route-helpers'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { categoryOf } from '@/lib/templates/categories'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const MAX_IDS = 100

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { channel?: unknown; ids?: unknown; category?: unknown } | null
  const category = categoryOf(body?.category)
  const ids = Array.isArray(body?.ids) ? [...new Set(body.ids.filter((i): i is string => typeof i === 'string' && UUID.test(i)))] : []
  const channel = body?.channel
  if (!category || (channel !== 'email' && channel !== 'sms') || ids.length === 0 || ids.length > MAX_IDS) return NextResponse.json({ error: 'invalid' }, { status: 400 })

  const table = channel === 'email' ? 'email_templates' : 'sms_templates'
  const run = async (accountId: string) => {
    const { data, error } = await supabaseAdmin().from(table).update({ category }).eq('account_id', accountId).in('id', ids).select('id')
    if (error) throw new Error(`Could not change the category: ${error.message}`)
    return { updated: (data ?? []).length }
  }
  return channel === 'email' ? withEmail('admin', run) : withSms('admin', run)
}
