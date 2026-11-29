// /api/integrations/[id]/ads - POST (admins) for a connected Meta Ads / TikTok Ads integration:
//   { action: 'select', ad_account_id }  choose which granted ad account to report on (and sync it now)
//   { action: 'sync' }                    pull the latest spend now

import { NextResponse } from 'next/server'

import { requireRole } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { integrationError, readJson } from '@/lib/integrations/http'
import { selectAdAccount } from '@/lib/ads/connection'
import { syncAdsIntegration } from '@/lib/ads/run-sync'

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await requireRole('admin')
    const rl = checkRateLimit(`admin:adsSync:${ctx.userId}`, RATE_LIMITS.adminAction)
    if (!rl.success) return rateLimitResponse(rl)
    const { id } = await params
    const body = await readJson(request)
    if (!body) return NextResponse.json({ error: 'Request body must be a JSON object' }, { status: 400 })
    const db = supabaseAdmin()

    if (body.action === 'select') {
      const adAccountId = typeof body.ad_account_id === 'string' ? body.ad_account_id : ''
      if (!(await selectAdAccount(db, ctx.accountId, id, adAccountId))) return NextResponse.json({ error: 'That ad account was not shared with us.' }, { status: 400 })
    } else if (body.action !== 'sync') {
      return NextResponse.json({ error: 'Unknown action' }, { status: 400 })
    }

    const { data: row } = await db.from('integrations').select('id, account_id, kind, config, secrets, last_ok_at').eq('id', id).eq('account_id', ctx.accountId).in('kind', ['meta_ads', 'tiktok_ads']).maybeSingle()
    if (!row) return NextResponse.json({ error: 'Integration not found' }, { status: 404 })
    const r = await syncAdsIntegration(db, row as never)
    if ('error' in r) return NextResponse.json({ ok: false, error: r.error })
    return NextResponse.json({ ok: true, rows: r.rows })
  } catch (err) {
    return integrationError(err, 'POST /api/integrations/:id/ads')
  }
}
