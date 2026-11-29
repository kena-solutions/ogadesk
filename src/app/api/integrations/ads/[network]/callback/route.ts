// /api/integrations/ads/[network]/callback - the network sends the admin back here (Meta: ?code, TikTok: ?auth_code). The
// state must be valid and belong to the signed-in admin's workspace; then the code is exchanged, the granted ad accounts are
// listed and stored (token sealed), and the first sync starts when there is only one account to choose from.

import { NextResponse } from 'next/server'

import { requireRole } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { metaValue } from '@/lib/platform-config'
import { publicOrigin } from '@/lib/seo'
import { verifyState } from '@/lib/integrations/google-oauth'
import { exchangeMetaCode, exchangeTiktokCode, listMetaAccounts, listTiktokAccounts, type AdAccount } from '@/lib/ads/connect'
import { saveAdsConnection } from '@/lib/ads/connection'
import { syncAdsIntegration } from '@/lib/ads/run-sync'

const pageOf = (network: string) => (network === 'meta' ? 'meta_ads' : 'tiktok_ads')

export async function GET(request: Request, { params }: { params: Promise<{ network: string }> }) {
  const { network } = await params
  const origin = publicOrigin(request)
  if (network !== 'meta' && network !== 'tiktok') return NextResponse.json({ error: 'Unknown network' }, { status: 404 })
  const back = (reason: string) => NextResponse.redirect(`${origin}/integrations/${pageOf(network)}?ads=${reason}`)
  try {
    const url = new URL(request.url)
    if (url.searchParams.get('error') || url.searchParams.get('error_reason')) return back('denied')
    const code = url.searchParams.get(network === 'meta' ? 'code' : 'auth_code')
    const secret = process.env.ENCRYPTION_KEY
    const state = secret ? await verifyState(url.searchParams.get('state') ?? '', secret) : null
    if (!code || !state) return back('expired')

    const ctx = await requireRole('admin')
    if (ctx.accountId !== state.aid || ctx.userId !== state.uid) return back('expired')

    const db = supabaseAdmin()
    const [appId, appSecret] = await Promise.all([
      metaValue(network === 'meta' ? 'META_APP_ID' : 'TIKTOK_APP_ID', db),
      metaValue(network === 'meta' ? 'META_APP_SECRET' : 'TIKTOK_APP_SECRET', db),
    ])
    if (!appId || !appSecret) return back('not_configured')

    let accessToken: string
    let expiresAt: string | null = null
    let accounts: AdAccount[]
    if (network === 'meta') {
      const t = await exchangeMetaCode({ code, appId, appSecret, redirectUri: `${origin}/api/integrations/ads/meta/callback` })
      accessToken = t.accessToken
      expiresAt = t.expiresAt
      accounts = await listMetaAccounts(accessToken)
    } else {
      const t = await exchangeTiktokCode({ authCode: code, appId, appSecret })
      accessToken = t.accessToken
      accounts = await listTiktokAccounts(accessToken, t.advertiserIds)
    }
    if (accounts.length === 0) return back('no_accounts')

    const saved = await saveAdsConnection(db, { accountId: ctx.accountId, userId: ctx.userId, network, accessToken, expiresAt, accounts })
    const { data: row } = await db.from('integrations').select('id, account_id, kind, config, secrets, last_ok_at').eq('id', saved.id).single()
    if (row && (row.config as { ad_account_id?: string }).ad_account_id) await syncAdsIntegration(db, row as never)
    return back(saved.reconnected ? 'reconnected' : 'connected')
  } catch (err) {
    console.error('[ads callback]', err instanceof Error ? err.message : err)
    return back('error')
  }
}
