// /api/integrations/google/callback - Google sends the admin back here. The state must be valid, unexpired and
// belong to the signed-in admin's current workspace; then the code is exchanged for a refresh token (stored
// encrypted) and the calendar tools are added.

import { NextResponse } from 'next/server'

import { requireRole } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { resolveCredentials } from '@/lib/integrations/credentials'
import { publicOrigin } from '@/lib/seo'
import { CONTACTS_SCOPE, exchangeCode, verifyState } from '@/lib/integrations/google-oauth'
import { googleRedirectPath, saveGoogleConnection, saveGoogleContactsConnection } from '@/lib/integrations/google-connect'

export async function GET(request: Request) {
  const origin = publicOrigin(request)
  let dest = '/integrations'
  const back = (reason: string) => NextResponse.redirect(`${origin}${dest}?google=${reason}`)
  try {
    const url = new URL(request.url)
    const code = url.searchParams.get('code')
    const secret = process.env.ENCRYPTION_KEY
    const state = secret ? await verifyState(url.searchParams.get('state') ?? '', secret) : null
    const kind = state?.k ?? 'google_calendar'
    // Land on that integration's own page (also when access was denied), not the catalog.
    if (state) dest = `/integrations/${kind}`
    if (url.searchParams.get('error')) return back('denied')
    if (!code || !state) return back('expired')

    const ctx = await requireRole('admin')
    if (ctx.accountId !== state.aid || ctx.userId !== state.uid) return back('expired')

    const db = supabaseAdmin()
    const creds = (await resolveCredentials(db, ctx.accountId, kind)).values
    const clientId = creds?.client_id
    const clientSecret = creds?.client_secret
    if (!clientId || !clientSecret) return back('not_configured')

    const tokens = await exchangeCode({ code, clientId, clientSecret, redirectUri: `${origin}${googleRedirectPath}` })
    if (kind === 'google_contacts') {
      if (!tokens.scope.split(' ').includes(CONTACTS_SCOPE)) return back('scopes')
      const saved = await saveGoogleContactsConnection(db, { accountId: ctx.accountId, userId: ctx.userId, email: tokens.email, refreshToken: tokens.refreshToken })
      return back(saved.reconnected ? 'reconnected' : 'connected')
    }
    if (!/calendar\.events/.test(tokens.scope)) return back('scopes')
    const { data: acct } = await db.from('accounts').select('timezone').eq('id', ctx.accountId).maybeSingle()
    const saved = await saveGoogleConnection(db, {
      accountId: ctx.accountId, userId: ctx.userId, email: tokens.email, refreshToken: tokens.refreshToken, timezone: (acct?.timezone as string | null) ?? null,
    })
    return back(saved.reconnected ? 'reconnected' : 'connected')
  } catch (err) {
    console.error('[google callback]', err instanceof Error ? err.message : err)
    return back('error')
  }
}
