// POST /api/oauth/authorize: the Allow / Cancel buttons on the approval screen. Needs the person's own session. Sends them
// back to the app with a one-time code (or an access_denied error), never anywhere but a registered address.
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { consentScopes, isConsentPreset } from '@/lib/oauth/consent'
import { isValidChallenge } from '@/lib/oauth/pkce'
import { callbackUrl, redirectMatches } from '@/lib/oauth/redirect'
import { createCode, OAuthError } from '@/lib/oauth/tokens'
import { publicOrigin } from '@/lib/seo'

export const dynamic = 'force-dynamic'

const bad = (message: string) => new Response(message, { status: 400, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })
const go = (location: string) => new Response(null, { status: 303, headers: { Location: location, 'Cache-Control': 'no-store' } })

export async function POST(request: Request) {
  try {
    // Only our own approval screen may submit this.
    const origin = request.headers.get('origin')
    if (origin && origin !== publicOrigin(request) && origin !== new URL(request.url).origin) return bad('Cross-site request refused.')

    const ctx = await getCurrentAccount()
    const f = await request.formData()
    const s = (k: string) => (typeof f.get(k) === 'string' ? (f.get(k) as string) : '')
    const clientId = s('client_id'), redirectUri = s('redirect_uri'), state = s('state'), challenge = s('code_challenge')
    if (!isValidChallenge(challenge)) return bad('Bad request.')
    const db = supabaseAdmin()
    const { data } = await db.from('oauth_clients').select('redirect_uris').eq('client_id', clientId).maybeSingle()
    const client = data as { redirect_uris: string[] } | null
    if (!client || !redirectMatches(client.redirect_uris, redirectUri)) return bad('Unknown app.')

    if (s('decision') !== 'allow') return go(callbackUrl(redirectUri, { error: 'access_denied', state }))
    const preset = s('scope_preset')
    if (!isConsentPreset(preset)) return bad('Choose what to share.')
    const scopes = consentScopes(preset, ctx.role)
    const code = await createCode(db, { clientId, accountId: ctx.accountId, userId: ctx.userId, scopes, redirectUri, codeChallenge: challenge })
    return go(callbackUrl(redirectUri, { code, state }))
  } catch (e) {
    if (e instanceof OAuthError) return bad(e.message)
    return toErrorResponse(e)
  }
}
