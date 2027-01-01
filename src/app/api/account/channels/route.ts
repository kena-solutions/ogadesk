// ============================================================
// /api/account/channels - which channels the workspace uses.
//
//   GET   → { picked, pickable, connected, visible }  (any member)
//   PATCH { channels } → save the pick.               (owner)
// ============================================================

import { NextResponse } from 'next/server'

import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { channelState, saveChannels } from '@/lib/channels/access'
import { smsAccess } from '@/lib/channels/sms/access'
import { parseChannels } from '@/lib/channels/registry'
import { supabaseAdmin } from '@/lib/flows/admin-client'

export async function GET() {
  try {
    const ctx = await getCurrentAccount()
    const db = supabaseAdmin()
    // `sms` and `ads` ride along with the channels: neither is a channel, but they are the same kind of "what can this
    // workspace use" fact. `ads` = an ad account is connected, which is what shows the Ads tab.
    const [state, sms, ads] = await Promise.all([
      channelState(db, ctx.accountId),
      smsAccess(db, ctx.accountId),
      db.from('integrations').select('id', { count: 'exact', head: true }).eq('account_id', ctx.accountId).in('kind', ['meta_ads', 'tiktok_ads']),
    ])
    return NextResponse.json({ ...state, sms: sms.enabled, ads: (ads.count ?? 0) > 0 })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function PATCH(request: Request) {
  try {
    const ctx = await getCurrentAccount()
    if (ctx.role !== 'owner') return NextResponse.json({ error: 'Only the workspace owner can do this' }, { status: 403 })

    const body = (await request.json().catch(() => null)) as { channels?: unknown } | null
    const parsed = parseChannels(body?.channels)
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 })

    const saved = await saveChannels(supabaseAdmin(), ctx.accountId, parsed.channels)
    if (!saved.ok) {
      return NextResponse.json({ error: saved.reason, channel: saved.channel }, { status: saved.reason === 'connected' ? 409 : 403 })
    }
    return NextResponse.json({ ok: true, channels: saved.channels })
  } catch (err) {
    return toErrorResponse(err)
  }
}
