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
import { isFeatureEnabled } from '@/lib/features/use-cases'
import { metaValue } from '@/lib/platform-config'
import { assertIntegrationRoom } from '@/lib/integrations/manage'
import { PlanLimitError } from '@/lib/billing/entitlements'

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
    if (network === 'meta') {
      const { data: account } = await db.from('accounts').select('use_cases').eq('id', ctx.accountId).maybeSingle()
      if (!isFeatureEnabled('card.metaAds', account?.use_cases as string[] | null)) return back('not_available')
    }
    // Every integration counts toward the plan limit: say so now, not after the sign-in round trip. Reconnecting is free.
    const { data: existing } = await db.from('integrations').select('id').eq('account_id', ctx.accountId).eq('kind', adsPage(network)).maybeSingle()
    if (!existing) {
      try {
        await assertIntegrationRoom(db, ctx.accountId)
      } catch (e) {
        if (e instanceof PlanLimitError) return back('plan_limit')
        throw e
      }
    }
    const creds = await resolveCredentials(db, ctx.accountId, adsPage(network))
    const appId = creds.values?.app_id
    const secret = process.env.ENCRYPTION_KEY
    if (!appId || !secret) return back('not_configured')
    const state = await signState({ aid: ctx.accountId, uid: ctx.userId }, secret)
    const redirect = `${origin}${adsRedirectPath(network)}`
    if (network === 'tiktok') return NextResponse.redirect(tiktokAuthUrl(appId, redirect, state))
    // The configuration id belongs to the platform's Meta app, not to a workspace's own.
    const configId = creds.source === 'platform' ? await metaValue('META_ADS_CONFIG_ID', db) : null
    return NextResponse.redirect(metaAuthUrl(appId, redirect, state, configId))
  } catch (err) {
    console.error('[ads start]', err instanceof Error ? err.message : err)
    return back('error')
  }
}
