// POST /api/oauth/register: dynamic client registration (RFC 7591) so an AI app can introduce itself. Public clients only
// (PKCE, no secret). Anonymous by design, so it is rate limited per address and capped.
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { OAUTH_CORS } from '@/lib/oauth/metadata'
import { isAllowedRedirectUri } from '@/lib/oauth/redirect'
import { randomToken } from '@/lib/oauth/tokens'
import { checkRateLimit, getClientIp, RATE_LIMITS } from '@/lib/rate-limit'

export const dynamic = 'force-dynamic'

const err = (code: string, description: string, status = 400) =>
  Response.json({ error: code, error_description: description }, { status, headers: OAUTH_CORS })

export async function POST(request: Request) {
  const limit = checkRateLimit(`oauth-register:${getClientIp(request)}`, RATE_LIMITS.oauthPublic)
  if (!limit.success) return err('invalid_request', 'Too many requests. Try again shortly.', 429)
  const body = (await request.json().catch(() => null)) as { client_name?: unknown; redirect_uris?: unknown } | null
  const uris = Array.isArray(body?.redirect_uris) ? body.redirect_uris : []
  if (uris.length === 0 || uris.length > 10 || !uris.every(isAllowedRedirectUri)) return err('invalid_redirect_uri', 'Provide 1-10 valid redirect URIs (https, localhost or an app scheme).')
  const name = typeof body?.client_name === 'string' && body.client_name.trim() ? body.client_name.trim().slice(0, 80) : 'AI app'
  const clientId = randomToken('wacrm_client_')
  const { error } = await supabaseAdmin().from('oauth_clients').insert({ client_id: clientId, name, redirect_uris: uris as string[] })
  if (error) { console.error('[oauth/register]', error.message); return err('server_error', 'Could not register the app.', 500) }
  return Response.json({
    client_id: clientId, client_name: name, redirect_uris: uris, token_endpoint_auth_method: 'none',
    grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'],
  }, { status: 201, headers: OAUTH_CORS })
}

export const OPTIONS = () => new Response(null, { status: 204, headers: OAUTH_CORS })
