// GET /api/channels/email/c/<token>/<n> - a tracked link in a campaign email. The destination comes from
// the campaign's saved link list, never from the URL, so this cannot send anyone somewhere new.

import { NextResponse } from 'next/server'

import { readRecipientToken } from '@/lib/campaigns/tracking'
import { clickTarget, looksAutomatic, recordHit } from '@/lib/channels/email/hits'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { SITE_URL } from '@/lib/seo'

export async function GET(request: Request, { params }: { params: Promise<{ token: string; n: string }> }) {
  const { token, n } = await params
  const recipientId = readRecipientToken(token)
  const index = /^\d{1,4}$/.test(n) ? Number(n) : -1
  if (!recipientId || index < 0) return NextResponse.redirect(SITE_URL, 302)
  const db = supabaseAdmin()
  const target = await clickTarget(db, recipientId, index)
  if (!target) return NextResponse.redirect(SITE_URL, 302)
  await recordHit(db, { recipientId, kind: 'click', url: target.url, automatic: looksAutomatic(request.headers.get('user-agent'), 'click', target.sinceSentMs) })
  return NextResponse.redirect(target.url, 302)
}
