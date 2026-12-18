// GET /api/account/trial - the free trial this workspace is on, for the dashboard tag. { trial: null } when it is not on one.
import { NextResponse } from 'next/server'

import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'

const DAY_MS = 86_400_000

export async function GET() {
  try {
    const { supabase, accountId } = await getCurrentAccount()
    const { data: sub } = await supabase
      .from('account_subscriptions')
      .select('plan_id, status, current_period_end')
      .eq('account_id', accountId)
      .maybeSingle()
    if (!sub || sub.status !== 'trialing' || !sub.current_period_end) return NextResponse.json({ trial: null })
    const endsAt = String(sub.current_period_end)
    if (new Date(endsAt).getTime() <= Date.now()) return NextResponse.json({ trial: null })

    const admin = supabaseAdmin()
    const [{ data: plan }, { data: grant }] = await Promise.all([
      admin.from('plans').select('name').eq('id', sub.plan_id).maybeSingle(),
      admin.from('trial_grants').select('source').eq('account_id', accountId).order('started_at', { ascending: false }).limit(1).maybeSingle(),
    ])
    return NextResponse.json({
      trial: {
        planName: (plan?.name as string | undefined) ?? String(sub.plan_id),
        endsAt,
        daysLeft: Math.max(1, Math.ceil((new Date(endsAt).getTime() - Date.now()) / DAY_MS)),
        isDefault: grant?.source === 'default',
      },
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}
