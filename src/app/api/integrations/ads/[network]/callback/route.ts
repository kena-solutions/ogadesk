// /api/integrations/ads/[network]/callback - the network sends the admin back here (Meta: ?code, TikTok: ?auth_code). The
// state must be valid and belong to the signed-in admin's workspace; then the code is exchanged, the granted ad accounts are
// listed and stored (token sealed), and the first sync starts when there is only one account to choose from.

import { NextResponse } from 'next/server'

import { requireRole } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { resolveCredentials } from '@/lib/integrations/credentials'
import { publicOrigin } from '@/lib/seo'
import { verifyState } from '@/lib/integrations/google-oauth'
import { exchangeMetaCode, exchangeTiktokCode, listMetaAccounts, listMetaPages, listMetaPermissions, listTiktokAccounts, metaUserId, type AdAccount, type MetaPage } from '@/lib/ads/connect'
import { refreshLinks, saveLinks } from '@/lib/ads/links'
import { queueAdsConnectedEmails } from '@/lib/email/queue'
import { saveAdsConnection, selectedAdAccounts } from '@/lib/ads/connection'
import { syncAdsIntegration } from '@/lib/ads/run-sync'

const pageOf = (network: string) => (network === 'meta' ? 'meta_ads' : 'tiktok_ads')

export async function GET(request: Request, { params }: { params: Promise<{ network: string }> }) {
  const { network } = await params
  const origin = publicOrigin(request)
  if (network !== 'meta' && network !== 'tiktok') return NextResponse.json({ error: 'Unknown network' }, { status: 404 })
  const back = (reason: string) => NextResponse.redirect(`${origin}/integrations/${pageOf(network)}?ads=${reason}`)
  // Where we are, so a failure says which part broke instead of one catch-all message.
  let step: 'start' | 'sign_in' | 'accounts' | 'save' = 'start'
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
    const creds = (await resolveCredentials(db, ctx.accountId, network === 'meta' ? 'meta_ads' : 'tiktok_ads')).values
    const appId = creds?.app_id
    const appSecret = creds?.app_secret
    if (!appId || !appSecret) return back('not_configured')

    let accessToken: string
    let expiresAt: string | null = null
    let accounts: AdAccount[]
    let meta: { pages: MetaPage[]; permissions: string[]; userId: string | null } | undefined
    step = 'sign_in'
    if (network === 'meta') {
      const t = await exchangeMetaCode({ code, appId, appSecret, redirectUri: `${origin}/api/integrations/ads/meta/callback` })
      accessToken = t.accessToken
      expiresAt = t.expiresAt
      step = 'accounts'
      const permissions = await listMetaPermissions(accessToken, { appId, appSecret })
      if (!permissions.includes('ads_read')) {
        console.error('[ads callback] meta did not grant ads_read; granted:', permissions.join(',') || 'nothing')
        return back('declined')
      }
      accounts = await listMetaAccounts(accessToken)
      // Without the Page permissions the sign-in still saves, and the card says which ones are missing.
      const pages = permissions.includes('pages_show_list') ? await listMetaPages(accessToken) : []
      meta = { pages, permissions, userId: await metaUserId(accessToken) }
    } else {
      const t = await exchangeTiktokCode({ authCode: code, appId, appSecret })
      accessToken = t.accessToken
      step = 'accounts'
      accounts = await listTiktokAccounts(accessToken, t.advertiserIds)
    }
    if (accounts.length === 0) return back('no_accounts')

    step = 'save'
    const saved = await saveAdsConnection(db, { accountId: ctx.accountId, userId: ctx.userId, network, accessToken, expiresAt, accounts, meta })
    // The connection is saved from here on. A first sync that fails must not read as "could not connect"; the card
    // shows the sync's own error and the hourly run tries again.
    try {
      const { data: row } = await db.from('integrations').select('id, account_id, kind, config, secrets, last_ok_at').eq('id', saved.id).single()
      if (row && network === 'meta') {
        let linked = saved.reconnected ? await refreshLinks(db, row as never) : 0
        // Nothing to choose: one Page and one ad account pair themselves.
        if (!linked && meta?.pages.length === 1 && accounts.length === 1) {
          const { added } = await saveLinks(db, row as never, [{ page_id: meta.pages[0].id, ad_account_id: accounts[0].id }])
          await queueAdsConnectedEmails(db, ctx.accountId, saved.id, ctx.userId, added)
          linked = added.length
        }
        const legacy = (row.config as { ad_account_id?: string | null }).ad_account_id
        if (linked || legacy) await syncAdsIntegration(db, row as never)
      } else if (row && selectedAdAccounts(row.config as { ad_account_ids?: string[] }).length > 0) await syncAdsIntegration(db, row as never)
    } catch (err) {
      console.error('[ads callback] after save', network, err instanceof Error ? err.message : err)
    }
    return back(saved.reconnected ? 'reconnected' : 'connected')
  } catch (err) {
    console.error('[ads callback]', network, step, err instanceof Error ? err.message : err)
    if (err instanceof Error && err.message.startsWith('plan_limit:')) return back('plan_limit')
    return back(step === 'start' ? 'error' : `${step}_failed`)
  }
}
