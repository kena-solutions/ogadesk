// GET /api/dashboard/messaging?channel=sms|email&days=7&tz=Africa/Lagos - what one dashboard card shows: what is
// left to send with, what was sent in the period, how campaigns did and the latest one, and the transactional sends (any member).
// Pack prices are not here: the "Top up" dialog asks for them when it opens.

import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { getEntitlements } from '@/lib/billing/entitlements'
import { emailUsage } from '@/lib/channels/email/credits'
import { smsAccess } from '@/lib/channels/sms/access'
import { supabaseAdmin } from '@/lib/flows/admin-client'

const DAYS = [1, 7, 30, 90]

function timeZone(asked: string | null): string {
  try {
    return asked ? new Intl.DateTimeFormat('en-US', { timeZone: asked }).resolvedOptions().timeZone : 'UTC'
  } catch {
    return 'UTC'
  }
}

export async function GET(request: Request) {
  try {
    const { accountId } = await requireRole('viewer')
    const query = new URL(request.url).searchParams
    const channel = query.get('channel')
    if (channel !== 'sms' && channel !== 'email') return NextResponse.json({ error: "'channel' must be sms or email" }, { status: 400 })
    const asked = Number(query.get('days'))
    const days = DAYS.includes(asked) ? asked : 7
    const db = supabaseAdmin()
    if (channel === 'sms' && !(await smsAccess(db, accountId)).enabled) return NextResponse.json({ error: 'unavailable' }, { status: 403 })

    const window = { p_account: accountId, p_channel: channel, p_days: days, p_tz: timeZone(query.get('tz')) }
    const [stats, txn] = await Promise.all([db.rpc('channel_send_stats', window), db.rpc('channel_transactional_stats', window)])
    if (stats.error) {
      console.error('[dashboard] messaging stats failed:', stats.error.message)
      return NextResponse.json({ error: 'failed' }, { status: 500 })
    }
    // The rest of the card still shows without it.
    if (txn.error) console.error('[dashboard] transactional stats failed:', txn.error.message)
    const transactional = txn.error ? null : txn.data

    if (channel === 'sms') {
      await Promise.resolve(db.rpc('sms_monthly_topup', { p_account: accountId })).catch(() => null)
      const [{ data: row }, { data: claimable }] = await Promise.all([
        db.from('sms_credits').select('balance, free').eq('account_id', accountId).maybeSingle(),
        db.rpc('sms_signup_credits', { p_account: accountId }),
      ])
      const credits = row as { balance?: number; free?: number } | null
      return NextResponse.json({ channel, days, stats: stats.data, transactional, sms: { balance: credits?.balance ?? 0, free: credits?.free ?? 0, claimable: Number(claimable ?? 0) } })
    }

    const [usage, { limits }, domain] = await Promise.all([
      emailUsage(db, accountId),
      getEntitlements(db, accountId),
      db.from('email_sending_domains').select('id').eq('account_id', accountId).eq('sending_allowed', true).limit(1),
    ])
    const cap = (k: 'emails_per_day' | 'emails_per_month') => (typeof limits[k] === 'number' ? (limits[k] as number) : null)
    return NextResponse.json({
      channel,
      days,
      stats: stats.data,
      transactional,
      email: { today: usage.today, month: usage.month, bought: usage.balance, daily: cap('emails_per_day'), monthly: cap('emails_per_month'), connected: (domain.data?.length ?? 0) > 0 },
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}
