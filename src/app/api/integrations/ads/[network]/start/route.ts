// /api/integrations/ads/[network]/start - GET: an admin clicked "Connect Meta Ads" / "Connect TikTok Ads". Redirects to the
// network's sign-in with a signed state (workspace + admin, 10 minutes). network = meta | tiktok.

import { NextResponse } from 'next/server'

import { requireRole } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { integrationIsLive } from '@/lib/integrations/live'
import { resolveCredentials } from '@/lib/integrations/credentials'
import { publicOrigin } from '@/lib/seo'
import { signState } from '@/lib/integrations/google-oauth'
import { metaAuthUrl, tiktokAuthUrl } from '@/lib/ads/connect'

export const adsRedirectPath = (network: string) => `/api/integrations/ads/${network}/callback`
export const adsPage = (network: string) => (network === 'meta' ? 'meta_ads' : 'tiktok_ads')

export async function GET(request: Request, { params }: { params: Promise<{ network: string }> }) {
  const { network } = await params
  const origin = publicOrigin(request)
  if (network !== 'meta' && network !== 'tiktok') return NextResponse.json({ error: 'Unknown network' }, { status: 404 })
  const back = (reason: string) => NextResponse.redirect(`${origin}/integrations/${adsPage(network)}?ads=${reason}`)
  try {
    const ctx = await requireRole('admin')
    const db = supabaseAdmin()
    if (!(await integrationIsLive(adsPage(network), db))) return back('not_configured')
    const appId = (await resolveCredentials(db, ctx.accountId, adsPage(network))).values?.app_id
    const secret = process.env.ENCRYPTION_KEY
    if (!appId || !secret) return back('not_configured')
    const state = await signState({ aid: ctx.accountId, uid: ctx.userId }, secret)
    const redirect = `${origin}${adsRedirectPath(network)}`
    return NextResponse.redirect(network === 'meta' ? metaAuthUrl(appId, redirect, state) : tiktokAuthUrl(appId, redirect, state))
  } catch (err) {
    console.error('[ads start]', err instanceof Error ? err.message : err)
    return back('error')
  }
}
