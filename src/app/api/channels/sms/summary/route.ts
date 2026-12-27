// GET /api/channels/sms/summary?days=30 - the numbers behind Settings → SMS: simple stats for the last 7, 30 or 90
// days (any member) and the SMS credit purchases (admin+, like the billing history).

import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { hasMinRole } from '@/lib/auth/roles'
import { smsAccess } from '@/lib/channels/sms/access'
import { supabaseAdmin } from '@/lib/flows/admin-client'

const DAYS = [7, 30, 90]

export async function GET(request: Request) {
  try {
    const { accountId, role } = await requireRole('viewer')
    const db = supabaseAdmin()
    if (!(await smsAccess(db, accountId)).enabled) return NextResponse.json({ error: 'unavailable' }, { status: 403 })
    const asked = Number(new URL(request.url).searchParams.get('days'))
    const days = DAYS.includes(asked) ? asked : 30
    const [stats, purchases] = await Promise.all([
      db.rpc('sms_stats', { p_account: accountId, p_days: days }),
      hasMinRole(role, 'admin')
        ? db
            .from('subscription_payments')
            .select('id, amount, currency, status, provider, description, created_at')
            .eq('account_id', accountId)
            .like('description', 'SMS credits:%')
            .order('created_at', { ascending: false })
            .limit(50)
        : Promise.resolve({ data: null, error: null }),
    ])
    if (stats.error) return NextResponse.json({ error: 'failed' }, { status: 500 })
    return NextResponse.json({
      days,
      stats: stats.data,
      // Null for members below admin: they do not see payments.
      purchases: purchases.data
        ? purchases.data.map((p) => ({ id: p.id, amount: Number(p.amount), currency: p.currency, status: p.status, provider: p.provider, credits: Number(String(p.description).replace(/\D/g, '')) || 0, createdAt: p.created_at }))
        : null,
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}
