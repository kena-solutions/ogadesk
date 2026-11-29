// OAuth tokens for AI apps. An access token IS an api_keys row (managed_by 'oauth', expires in an hour) so every check the
// public API and MCP server already do applies unchanged. Refresh tokens rotate; presenting a spent one (a replay) revokes
// the whole grant. Server-side only, service-role client.
import { createHash, randomBytes } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'

import { generateApiKey } from '@/lib/api-keys/keys'
import { assistantScopesForRole } from '@/lib/assistant/scopes'
import { isAccountRole, type AccountRole } from '@/lib/auth/roles'

export const ACCESS_TOKEN_TTL_S = 60 * 60
export const REFRESH_TOKEN_TTL_S = 60 * 60 * 24 * 60
export const CODE_TTL_S = 10 * 60

export const sha256 = (v: string) => createHash('sha256').update(v).digest('hex')
export const randomToken = (prefix = '') => `${prefix}${randomBytes(32).toString('base64url')}`

export interface TokenResponse { access_token: string; token_type: 'Bearer'; expires_in: number; refresh_token: string; scope: string }
export class OAuthError extends Error {
  constructor(readonly code: 'invalid_request' | 'invalid_grant' | 'invalid_client' | 'unsupported_grant_type' | 'server_error', message: string, readonly status = 400) { super(message) }
}

const iso = (secondsFromNow: number) => new Date(Date.now() + secondsFromNow * 1000).toISOString()

/**
 * The person's current role in a workspace, or null if they left. A temporary (support-session) member whose time is up
 * counts as gone, and a read-only member is only ever a viewer, so a connected app never outlives or outranks them.
 */
export async function memberRole(db: SupabaseClient, accountId: string, userId: string): Promise<AccountRole | null> {
  const { data } = await db.from('account_members').select('account_role, expires_at, read_only').eq('account_id', accountId).eq('user_id', userId).maybeSingle()
  const row = data as { account_role?: unknown; expires_at?: string | null; read_only?: boolean | null } | null
  if (!row || !isAccountRole(row.account_role)) return null
  if (row.expires_at && new Date(row.expires_at).getTime() <= Date.now()) return null
  return row.read_only ? 'viewer' : row.account_role
}

async function mintPair(db: SupabaseClient, grant: { id: string; account_id: string; user_id: string; scopes: string[] }, clientName: string): Promise<TokenResponse> {
  const key = generateApiKey()
  const { error: keyErr } = await db.from('api_keys').insert({
    account_id: grant.account_id, created_by: grant.user_id, name: `${clientName} (connected app)`.slice(0, 80), key_prefix: key.prefix, key_hash: key.hash,
    scopes: grant.scopes, managed_by: 'oauth', oauth_grant_id: grant.id, expires_at: iso(ACCESS_TOKEN_TTL_S),
  })
  if (keyErr) throw new OAuthError('server_error', 'Could not issue a token.', 500)
  const refresh = randomToken('wacrm_rt_')
  const { error: rtErr } = await db.from('oauth_refresh_tokens').insert({ token_hash: sha256(refresh), grant_id: grant.id, expires_at: iso(REFRESH_TOKEN_TTL_S) })
  if (rtErr) throw new OAuthError('server_error', 'Could not issue a token.', 500)
  return { access_token: key.plaintext, token_type: 'Bearer', expires_in: ACCESS_TOKEN_TTL_S, refresh_token: refresh, scope: grant.scopes.join(' ') }
}

/** Trade an approved code for tokens. The code works once; every binding (client, redirect, PKCE) is checked by the caller first. */
export async function exchangeCode(db: SupabaseClient, args: { code: string; clientId: string; redirectUri: string; verify: (challenge: string) => boolean }): Promise<TokenResponse> {
  const hash = sha256(args.code)
  const { data } = await db.from('oauth_codes').select('code_hash, client_id, account_id, user_id, scopes, redirect_uri, code_challenge, expires_at, used_at').eq('code_hash', hash).maybeSingle()
  const row = data as { client_id: string; account_id: string; user_id: string; scopes: string[]; redirect_uri: string; code_challenge: string; expires_at: string; used_at: string | null } | null
  if (!row) throw new OAuthError('invalid_grant', 'That code is not valid.')
  // Claim first: two parallel requests with one code must not both succeed.
  const { data: claimed } = await db.from('oauth_codes').update({ used_at: new Date().toISOString() }).eq('code_hash', hash).is('used_at', null).select('code_hash')
  if (!claimed?.length || row.used_at) throw new OAuthError('invalid_grant', 'That code was already used.')
  if (new Date(row.expires_at).getTime() < Date.now()) throw new OAuthError('invalid_grant', 'That code has expired.')
  if (row.client_id !== args.clientId || row.redirect_uri !== args.redirectUri) throw new OAuthError('invalid_grant', 'That code was issued to a different app.')
  if (!args.verify(row.code_challenge)) throw new OAuthError('invalid_grant', 'The code verifier does not match.')
  const role = await memberRole(db, row.account_id, row.user_id)
  if (!role) throw new OAuthError('invalid_grant', 'This person is no longer in the workspace.')

  const { data: client } = await db.from('oauth_clients').select('name').eq('client_id', row.client_id).maybeSingle()
  // Never more than the person's role allows today.
  const allowed = new Set(assistantScopesForRole(role))
  const scopes = row.scopes.filter((s) => allowed.has(s as never))
  const { data: grant, error } = await db.from('oauth_grants').insert({ client_id: row.client_id, account_id: row.account_id, user_id: row.user_id, scopes }).select('id, account_id, user_id, scopes').single()
  if (error || !grant) throw new OAuthError('server_error', 'Could not create the connection.', 500)
  return mintPair(db, grant as { id: string; account_id: string; user_id: string; scopes: string[] }, (client as { name?: string } | null)?.name ?? 'AI app')
}

/** Rotate a refresh token: the old one is spent, the old access keys die, new ones are issued. */
export async function refreshTokens(db: SupabaseClient, args: { refreshToken: string; clientId: string }): Promise<TokenResponse> {
  const hash = sha256(args.refreshToken)
  const { data } = await db.from('oauth_refresh_tokens').select('grant_id, expires_at, used_at').eq('token_hash', hash).maybeSingle()
  const rt = data as { grant_id: string; expires_at: string; used_at: string | null } | null
  if (!rt) throw new OAuthError('invalid_grant', 'That refresh token is not valid.')
  const { data: g } = await db.from('oauth_grants').select('id, client_id, account_id, user_id, scopes, revoked_at').eq('id', rt.grant_id).maybeSingle()
  const grant = g as { id: string; client_id: string; account_id: string; user_id: string; scopes: string[]; revoked_at: string | null } | null
  if (!grant || grant.revoked_at || grant.client_id !== args.clientId) throw new OAuthError('invalid_grant', 'That connection was removed.')
  if (rt.used_at) {
    // A spent token came back: someone copied it. End the connection.
    await revokeGrant(db, grant.id)
    throw new OAuthError('invalid_grant', 'That refresh token was already used. The connection was ended; connect again.')
  }
  if (new Date(rt.expires_at).getTime() < Date.now()) throw new OAuthError('invalid_grant', 'That refresh token has expired.')
  const { data: claimed } = await db.from('oauth_refresh_tokens').update({ used_at: new Date().toISOString() }).eq('token_hash', hash).is('used_at', null).select('token_hash')
  if (!claimed?.length) { await revokeGrant(db, grant.id); throw new OAuthError('invalid_grant', 'That refresh token was already used.') }

  const role = await memberRole(db, grant.account_id, grant.user_id)
  if (!role) { await revokeGrant(db, grant.id); throw new OAuthError('invalid_grant', 'This person is no longer in the workspace.') }
  const allowed = new Set(assistantScopesForRole(role))
  const scopes = grant.scopes.filter((s) => allowed.has(s as never))
  await db.from('api_keys').update({ revoked_at: new Date().toISOString() }).eq('oauth_grant_id', grant.id).is('revoked_at', null)
  const { data: client } = await db.from('oauth_clients').select('name').eq('client_id', grant.client_id).maybeSingle()
  return mintPair(db, { ...grant, scopes }, (client as { name?: string } | null)?.name ?? 'AI app')
}

/** End a connection: no new tokens, and its live access keys stop working at once. */
export async function revokeGrant(db: SupabaseClient, grantId: string): Promise<void> {
  const now = new Date().toISOString()
  await db.from('oauth_grants').update({ revoked_at: now }).eq('id', grantId).is('revoked_at', null)
  await db.from('api_keys').update({ revoked_at: now }).eq('oauth_grant_id', grantId).is('revoked_at', null)
  await db.from('oauth_refresh_tokens').update({ used_at: now }).eq('grant_id', grantId).is('used_at', null)
}

/** Save an approval as a one-time code and return the plaintext to hand to the app. */
export async function createCode(db: SupabaseClient, args: { clientId: string; accountId: string; userId: string; scopes: string[]; redirectUri: string; codeChallenge: string }): Promise<string> {
  const code = randomToken('wacrm_code_')
  const { error } = await db.from('oauth_codes').insert({
    code_hash: sha256(code), client_id: args.clientId, account_id: args.accountId, user_id: args.userId, scopes: args.scopes,
    redirect_uri: args.redirectUri, code_challenge: args.codeChallenge, expires_at: iso(CODE_TTL_S),
  })
  if (error) throw new OAuthError('server_error', 'Could not save the approval.', 500)
  return code
}
