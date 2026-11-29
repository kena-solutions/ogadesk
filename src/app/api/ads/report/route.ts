// /api/ads/report?days=30 - GET: spend per campaign for the connected ad accounts, beside the Click-to-WhatsApp conversations
// those ads started, plus the recent sync log. Members read spend; the sync log is admin-only (RLS).

import { NextResponse } from 'next/server'

import { getCurrentAccount } from '@/lib/auth/account'
import { integrationError } from '@/lib/integrations/http'
import { buildAdsReport, type SpendRow } from '@/lib/ads/report'

export async function GET(request: Request) {
  try {
    const ctx = await getCurrentAccount()
    const days = Math.min(90, Math.max(1, Math.floor(Number(new URL(request.url).searchParams.get('days')) || 30)))
    const since = new Date(Date.now() - (days - 1) * 86_400_000).toISOString().slice(0, 10)

    const [spend, contacts, log] = await Promise.all([
      ctx.supabase.from('ad_spend_daily').select('network, campaign_id, campaign_name, ad_id, spend, currency, impressions, clicks').eq('account_id', ctx.accountId).gte('day', since).limit(20000),
      ctx.supabase.from('contacts').select('utm_campaign').eq('account_id', ctx.accountId).eq('utm_medium', 'click_to_whatsapp').gte('created_at', `${since}T00:00:00Z`).not('utm_campaign', 'is', null).limit(20000),
      ctx.supabase.from('integration_sync_log').select('id, integration_id, type, status, message, rows_count, created_at').eq('account_id', ctx.accountId).order('created_at', { ascending: false }).limit(20),
    ])
    if (spend.error) {
      console.error('[GET /api/ads/report]', spend.error)
      return NextResponse.json({ error: 'Could not load the report' }, { status: 500 })
    }
    const byAd = new Map<string, number>()
    for (const c of contacts.data ?? []) {
      const ad = String((c as { utm_campaign: string }).utm_campaign)
      byAd.set(ad, (byAd.get(ad) ?? 0) + 1)
    }
    return NextResponse.json({ days, ...buildAdsReport((spend.data ?? []) as SpendRow[], byAd), syncLog: log.data ?? [] })
  } catch (err) {
    return integrationError(err, 'GET /api/ads/report')
  }
}
