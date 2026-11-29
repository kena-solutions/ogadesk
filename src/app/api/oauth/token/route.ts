// POST /api/oauth/token: trade an approved code (or a refresh token) for an access token. Form-encoded per RFC 6749.
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { OAUTH_CORS } from '@/lib/oauth/metadata'
import { verifyS256 } from '@/lib/oauth/pkce'
import { exchangeCode, OAuthError, refreshTokens } from '@/lib/oauth/tokens'
import { checkRateLimit, getClientIp, RATE_LIMITS } from '@/lib/rate-limit'

export const dynamic = 'force-dynamic'

const fail = (code: string, description: string, status = 400) =>
  Response.json({ error: code, error_description: description }, { status, headers: { ...OAUTH_CORS, 'Cache-Control': 'no-store' } })

export async function POST(request: Request) {
  const limit = checkRateLimit(`oauth-token:${getClientIp(request)}`, RATE_LIMITS.oauthPublic)
  if (!limit.success) return fail('invalid_request', 'Too many requests. Try again shortly.', 429)

  const ct = request.headers.get('content-type') ?? ''
  const raw: Record<string, unknown> = ct.includes('application/json')
    ? ((await request.json().catch(() => ({}))) as Record<string, unknown>)
    : Object.fromEntries(new URLSearchParams(await request.text()))
  const str = (k: string) => (typeof raw[k] === 'string' ? (raw[k] as string) : '')
  const grant = str('grant_type')
  const clientId = str('client_id')
  if (!clientId) return fail('invalid_client', 'client_id is required.', 401)

  const db = supabaseAdmin()
  const { data: client } = await db.from('oauth_clients').select('client_id').eq('client_id', clientId).maybeSingle()
  if (!client) return fail('invalid_client', 'Unknown client.', 401)

  try {
    let tokens
    if (grant === 'authorization_code') {
      const code = str('code'); const redirectUri = str('redirect_uri'); const verifier = str('code_verifier')
      if (!code || !redirectUri || !verifier) return fail('invalid_request', 'code, redirect_uri and code_verifier are required.')
      tokens = await exchangeCode(db, { code, clientId, redirectUri, verify: (challenge) => verifyS256(verifier, challenge) })
    } else if (grant === 'refresh_token') {
      const refreshToken = str('refresh_token')
      if (!refreshToken) return fail('invalid_request', 'refresh_token is required.')
      tokens = await refreshTokens(db, { refreshToken, clientId })
    } else {
      return fail('unsupported_grant_type', 'Use authorization_code or refresh_token.')
    }
    return Response.json(tokens, { headers: { ...OAUTH_CORS, 'Cache-Control': 'no-store', Pragma: 'no-cache' } })
  } catch (e) {
    if (e instanceof OAuthError) return fail(e.code, e.message, e.status)
    console.error('[oauth/token]', e instanceof Error ? e.message : e)
    return fail('server_error', 'Something went wrong.', 500)
  }
}

export const OPTIONS = () => new Response(null, { status: 204, headers: OAUTH_CORS })
