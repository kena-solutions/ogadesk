/**
 * Hosted MCP endpoint (Streamable HTTP, stateless).
 *
 *   POST /api/mcp   Authorization: Bearer ogadesk_live_…   (or  X-API-Key: ogadesk_live_…, or  ?key=ogadesk_live_…)
 *
 * Auth is the same API key as the public API; its scopes decide which
 * tools exist (see lib/mcp/server.ts). A fresh server + transport is
 * built per request - no session state, safe on Workers isolates.
 */
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'
import { extractKey, requireApiKey } from '@/lib/auth/api-context'
import { toApiErrorResponse } from '@/lib/api/v1/respond'
import { assertFeature, FeatureLockedError } from '@/lib/billing/entitlements'
import { createWacrmMcpServer } from '@/lib/mcp/server'
import { publicOrigin } from '@/lib/seo'

export const dynamic = 'force-dynamic'

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, GET, DELETE, OPTIONS',
  'Access-Control-Allow-Headers':
    'Authorization, X-API-Key, Content-Type, Accept, Mcp-Session-Id, Mcp-Protocol-Version, Last-Event-ID',
  'Access-Control-Expose-Headers': 'Mcp-Session-Id, WWW-Authenticate',
}

function withCors(res: Response): Response {
  const out = new Response(res.body, res)
  for (const [k, v] of Object.entries(CORS)) out.headers.set(k, v)
  return out
}

/**
 * Lets an app that only asks for a server URL connect: `?key=` is treated as the key when no header
 * carries one. MCP endpoint only (the REST API stays header-only). The key is never logged or echoed.
 */
function withUrlKey(request: Request): Request {
  if (extractKey(request)) return request
  const key = new URL(request.url).searchParams.get('key')?.trim()
  if (!key) return request
  const headers = new Headers(request.headers)
  headers.set('x-api-key', key)
  return new Request(request, { headers })
}

async function handle(original: Request): Promise<Response> {
  const request = withUrlKey(original)
  let ctx
  try {
    ctx = await requireApiKey(request)
  } catch (err) {
    const res = toApiErrorResponse(err)
    // resource_metadata lets an AI app that only knows this URL discover how to sign in (OAuth), instead of asking for a key.
    if (res.status === 401) res.headers.set('WWW-Authenticate', `Bearer realm="wacrm", resource_metadata="${publicOrigin(request)}/.well-known/oauth-protected-resource"`)
    return withCors(res)
  }

  try {
    await assertFeature(ctx.supabase, ctx.accountId, 'mcp')
  } catch (err) {
    if (err instanceof FeatureLockedError) {
      return withCors(
        Response.json({ error: { code: 'forbidden', message: err.message } }, { status: 402 }),
      )
    }
    throw err
  }

  // create_template only makes sense with a WhatsApp connection to submit under.
  let hasWhatsAppConnection = false
  if (ctx.scopes.includes('templates:write')) {
    const { count } = await ctx.supabase
      .from('whatsapp_config')
      .select('id', { count: 'exact', head: true })
      .eq('account_id', ctx.accountId)
    hasWhatsAppConnection = (count ?? 0) > 0
  }

  const server = createWacrmMcpServer(`Bearer ${extractKey(request) ?? ''}`, ctx.scopes, {
    hasWhatsAppConnection,
  })
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined, // stateless
    enableJsonResponse: true,
  })
  await server.connect(transport)
  return withCors(await transport.handleRequest(request))
}

export const POST = handle
export const GET = handle
export const DELETE = handle
export const OPTIONS = () => new Response(null, { status: 204, headers: CORS })
