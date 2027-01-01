import { META_GRAPH_VERSION } from './meta'
import { AdsApiError, str, type Fetcher } from './types'

// Sign-in + ad-account discovery for Meta Ads and TikTok Ads. Tokens are stored sealed by the caller.
//   Meta:   Facebook Login for Business (META_SCOPES, or a configuration id) -> code -> short-lived token -> long-lived (~60 days) token
//   TikTok: TikTok for Business auth -> auth_code -> access token (long-lived) + the advertisers it was granted on

export interface AdAccount {
  id: string
  name: string
  currency: string | null
}

export const META_SCOPES = ['ads_read', 'business_management', 'pages_show_list', 'pages_read_engagement']
/** Only for switching campaigns and ads on or off. Asked for at sign-in, but a connection without it still reports. */
export const META_MANAGE_SCOPE = 'ads_management'
const TIKTOK_API = 'https://business-api.tiktok.com/open_api/v1.3'

/** With a Login for Business configuration id, Meta takes the permissions from the configuration instead of `scope`. */
export function metaAuthUrl(appId: string, redirectUri: string, state: string, configId?: string | null): string {
  const u = new URL(`https://www.facebook.com/${META_GRAPH_VERSION}/dialog/oauth`)
  u.searchParams.set('client_id', appId)
  u.searchParams.set('redirect_uri', redirectUri)
  u.searchParams.set('state', state)
  u.searchParams.set('response_type', 'code')
  if (configId) {
    u.searchParams.set('config_id', configId)
    u.searchParams.set('override_default_response_type', 'true')
  } else {
    u.searchParams.set('scope', [...META_SCOPES, META_MANAGE_SCOPE].join(','))
  }
  return u.toString()
}

async function graph(path: string, params: Record<string, string>, f: Fetcher): Promise<Record<string, unknown>> {
  const res = await f(`https://graph.facebook.com/${META_GRAPH_VERSION}/${path}?${new URLSearchParams(params)}`, { signal: AbortSignal.timeout(15_000) })
  const j = (await res.json().catch(() => ({}))) as Record<string, unknown> & { error?: { message?: string } }
  if (!res.ok || j.error) throw new AdsApiError(`Meta: ${j.error?.message ?? `HTTP ${res.status}`}`, res.status, res.status === 401)
  return j
}

export async function exchangeMetaCode(
  args: { code: string; appId: string; appSecret: string; redirectUri: string },
  f: Fetcher = fetch,
): Promise<{ accessToken: string; expiresAt: string | null }> {
  const short = await graph('oauth/access_token', { client_id: args.appId, client_secret: args.appSecret, redirect_uri: args.redirectUri, code: args.code }, f)
  const shortToken = str(short.access_token)
  if (!shortToken) throw new AdsApiError('Meta did not return a token.')
  // Long-lived token so the hourly sync keeps working for about 60 days between sign-ins.
  const long = await graph('oauth/access_token', { grant_type: 'fb_exchange_token', client_id: args.appId, client_secret: args.appSecret, fb_exchange_token: shortToken }, f)
  const token = str(long.access_token) ?? shortToken
  const seconds = Number(long.expires_in)
  return { accessToken: token, expiresAt: Number.isFinite(seconds) && seconds > 0 ? new Date(Date.now() + seconds * 1000).toISOString() : null }
}

const MAX_LIST_PAGES = 10

/** Every row of a Graph list, following `paging.next`. */
async function graphList(path: string, params: Record<string, string>, f: Fetcher): Promise<Record<string, unknown>[]> {
  const out: Record<string, unknown>[] = []
  let after: string | null = null
  for (let page = 0; page < MAX_LIST_PAGES; page++) {
    const j = await graph(path, { ...params, limit: '100', ...(after ? { after } : {}) }, f)
    if (Array.isArray(j.data)) out.push(...(j.data as Record<string, unknown>[]))
    const paging = j.paging as { next?: string; cursors?: { after?: string } } | undefined
    after = paging?.next ? (paging.cursors?.after ?? null) : null
    if (!after) break
  }
  return out
}

export async function listMetaAccounts(accessToken: string, f: Fetcher = fetch): Promise<AdAccount[]> {
  const rows = await graphList('me/adaccounts', { fields: 'id,name,currency', access_token: accessToken }, f)
  return rows.flatMap((r) => {
    const id = str(r.id)
    return id ? [{ id, name: str(r.name) ?? id, currency: str(r.currency) }] : []
  })
}

export interface MetaPage {
  id: string
  name: string
  accessToken: string | null
}

export async function listMetaPages(accessToken: string, f: Fetcher = fetch): Promise<MetaPage[]> {
  const rows = await graphList('me/accounts', { fields: 'id,name,access_token', access_token: accessToken }, f)
  return rows.flatMap((r) => {
    const id = str(r.id)
    return id ? [{ id, name: str(r.name) ?? id, accessToken: str(r.access_token) }] : []
  })
}

/**
 * What the sign-in granted. A configuration that issues a System-user token does not report its grants on
 * `me/permissions`, only on `debug_token` (business permissions under `granular_scopes`), so both are read.
 */
export async function listMetaPermissions(accessToken: string, app: { appId: string; appSecret: string }, f: Fetcher = fetch): Promise<string[]> {
  const [mine, debug] = await Promise.allSettled([
    graphList('me/permissions', { access_token: accessToken }, f),
    graph('debug_token', { input_token: accessToken, access_token: `${app.appId}|${app.appSecret}` }, f),
  ])
  if (mine.status === 'rejected' && debug.status === 'rejected') throw mine.reason
  const listed = mine.status === 'fulfilled' ? mine.value.flatMap((r) => (r.status === 'granted' ? [str(r.permission)] : [])) : []
  const data = (debug.status === 'fulfilled' ? debug.value.data : null) as { scopes?: unknown[]; granular_scopes?: { scope?: unknown }[] } | null
  const described = [...(data?.scopes ?? []), ...(data?.granular_scopes ?? []).map((g) => g.scope)].map(str)
  return [...new Set([...listed, ...described].filter((p): p is string => !!p))]
}

/** The app-scoped id of the person who signed in; Meta's deauthorize and data-deletion callbacks send it. */
export async function metaUserId(accessToken: string, f: Fetcher = fetch): Promise<string | null> {
  return str((await graph('me', { fields: 'id', access_token: accessToken }, f)).id)
}

export function tiktokAuthUrl(appId: string, redirectUri: string, state: string): string {
  const u = new URL('https://business-api.tiktok.com/portal/auth')
  u.searchParams.set('app_id', appId)
  u.searchParams.set('redirect_uri', redirectUri)
  u.searchParams.set('state', state)
  return u.toString()
}

export async function exchangeTiktokCode(args: { authCode: string; appId: string; appSecret: string }, f: Fetcher = fetch): Promise<{ accessToken: string; advertiserIds: string[] }> {
  const res = await f(`${TIKTOK_API}/oauth2/access_token/`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ app_id: args.appId, secret: args.appSecret, auth_code: args.authCode }),
    signal: AbortSignal.timeout(15_000),
  })
  const j = (await res.json().catch(() => null)) as { code?: number; message?: string; data?: { access_token?: string; advertiser_ids?: unknown[] } } | null
  if (!res.ok || (j?.code !== undefined && j.code !== 0) || !j?.data?.access_token) throw new AdsApiError(`TikTok: ${j?.message ?? `HTTP ${res.status}`}`, res.status)
  return { accessToken: j.data.access_token, advertiserIds: (j.data.advertiser_ids ?? []).map(String) }
}

export async function listTiktokAccounts(accessToken: string, advertiserIds: string[], f: Fetcher = fetch): Promise<AdAccount[]> {
  if (advertiserIds.length === 0) return []
  const qs = new URLSearchParams({ advertiser_ids: JSON.stringify(advertiserIds), fields: JSON.stringify(['name', 'currency']) })
  const res = await f(`${TIKTOK_API}/advertiser/info/?${qs}`, { headers: { 'Access-Token': accessToken }, signal: AbortSignal.timeout(15_000) })
  const j = (await res.json().catch(() => null)) as { code?: number; message?: string; data?: { list?: Record<string, unknown>[] } } | null
  // If the names cannot be read, still offer the advertiser ids so the admin can pick one.
  if (!res.ok || (j?.code !== undefined && j.code !== 0)) return advertiserIds.map((id) => ({ id, name: id, currency: null }))
  const byId = new Map((j?.data?.list ?? []).map((r) => [String(r.advertiser_id), r]))
  return advertiserIds.map((id) => {
    const r = byId.get(id)
    return { id, name: str(r?.name) ?? id, currency: str(r?.currency) }
  })
}
