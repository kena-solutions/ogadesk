// GET /api/s/<token>/<n> - a tracked link in a campaign text. The destination comes from the campaign's
// saved link list, never from the URL, so this cannot send anyone somewhere new.

import { NextResponse } from 'next/server'

import { looksAutomatic, readSmsLinkToken } from '@/lib/campaigns/tracking'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { SITE_URL } from '@/lib/seo'

export async function GET(request: Request, { params }: { params: Promise<{ token: string; n: string }> }) {
  const { token, n } = await params
  const recipientId = readSmsLinkToken(token)
  const index = /^\d{1,4}$/.test(n) ? Number(n) : -1
  if (!recipientId || index < 0) return NextResponse.redirect(SITE_URL, 302)
  const db = supabaseAdmin()
  const { data } = await db.from('campaign_recipients').select('id, campaign_id, account_id, sent_at, campaign:campaigns(links)').eq('id', recipientId).maybeSingle()
  const row = data as unknown as { id: string; campaign_id: string; account_id: string; sent_at: string | null; campaign: { links: string[] } | null } | null
  const url = row?.campaign?.links?.[index]
  if (!row || !url || !/^https?:\/\//i.test(url)) return NextResponse.redirect(SITE_URL, 302)
  const sinceSent = row.sent_at ? Date.now() - new Date(row.sent_at).getTime() : null
  const automatic = looksAutomatic(request.headers.get('user-agent'), 'click', sinceSent)
  // One event per person and link and kind of visit: the report counts people, and repeats change nothing.
  const { error } = await db.from('campaign_events').insert(
    { account_id: row.account_id, campaign_id: row.campaign_id, recipient_id: row.id, channel: 'sms', type: 'click', url: url.slice(0, 2000), automatic, event_id: `smsclick:${row.id}:${index}:${automatic ? 'a' : 'h'}` },
    )
  if (error && error.code !== '23505') console.error('[sms click] not recorded:', error.message)
  return NextResponse.redirect(url, 302)
}
