// Whose app credentials an integration uses. The platform admin picks a mode per integration (console → Platform
// settings → Integrations, key INTEGRATION_KEYS_<ID>):
//   platform  only the platform's keys; workspaces cannot enter their own
//   customer  only the workspace's own keys (the platform's are never used)
//   both      the platform's keys by default; a workspace's own keys, when saved, win
// Only integrations listed in SPECS can be overridden. A workspace's keys live sealed in `integration_credentials`.

import type { SupabaseClient } from '@supabase/supabase-js'

import { decrypt } from '@/lib/whatsapp/encryption'
import { metaValue, type MetaKey } from '@/lib/platform-config'
import { sealSecrets } from './manage'

export type KeyMode = 'platform' | 'customer' | 'both'
export const KEY_MODES: readonly KeyMode[] = ['platform', 'customer', 'both']

export interface CredentialField {
  name: string
  secret: boolean
  /** The platform (console / Worker env) key this field falls back to. */
  platformKey: MetaKey
  /** Optional shape check for what the workspace pastes. */
  pattern?: RegExp
}

export const SPECS: Record<string, CredentialField[]> = {
  google_calendar: [
    { name: 'client_id', secret: false, platformKey: 'GOOGLE_OAUTH_CLIENT_ID', pattern: /^[\w.-]+\.apps\.googleusercontent\.com$/ },
    { name: 'client_secret', secret: true, platformKey: 'GOOGLE_OAUTH_CLIENT_SECRET' },
  ],
  google_contacts: [
    { name: 'client_id', secret: false, platformKey: 'GOOGLE_OAUTH_CLIENT_ID', pattern: /^[\w.-]+\.apps\.googleusercontent\.com$/ },
    { name: 'client_secret', secret: true, platformKey: 'GOOGLE_OAUTH_CLIENT_SECRET' },
  ],
  meta_ads: [
    { name: 'app_id', secret: false, platformKey: 'META_APP_ID', pattern: /^\d{5,20}$/ },
    { name: 'app_secret', secret: true, platformKey: 'META_APP_SECRET' },
  ],
  tiktok_ads: [
    { name: 'app_id', secret: false, platformKey: 'TIKTOK_APP_ID', pattern: /^\d{5,25}$/ },
    { name: 'app_secret', secret: true, platformKey: 'TIKTOK_APP_SECRET' },
  ],
}

export const isOverridable = (id: string) => id in SPECS

export async function keyModeFor(id: string, db: SupabaseClient): Promise<KeyMode> {
  const v = await metaValue(`INTEGRATION_KEYS_${id.toUpperCase()}`, db).catch(() => undefined)
  return (KEY_MODES as readonly string[]).includes(v ?? '') ? (v as KeyMode) : 'platform'
}

interface OwnRow {
  secrets: string | null
  secret_hints: Record<string, string> | null
  values: Record<string, string> | null
}

async function ownRow(db: SupabaseClient, accountId: string, id: string): Promise<OwnRow | null> {
  const { data } = await db.from('integration_credentials').select('secrets, secret_hints, values').eq('account_id', accountId).eq('integration_id', id).maybeSingle()
  return (data as OwnRow | null) ?? null
}

function ownValues(row: OwnRow | null, fields: CredentialField[]): Record<string, string> | null {
  if (!row) return null
  let secrets: Record<string, string> = {}
  try {
    if (row.secrets) secrets = JSON.parse(decrypt(row.secrets)) as Record<string, string>
  } catch {
    return null
  }
  const out: Record<string, string> = {}
  for (const f of fields) {
    const v = f.secret ? secrets[f.name] : row.values?.[f.name]
    if (!v) return null // a half-saved set is as good as none
    out[f.name] = v
  }
  return out
}

export interface Resolved {
  mode: KeyMode
  source: 'customer' | 'platform' | null
  values: Record<string, string> | null
}

/** The credentials to use for `id` in this workspace, per the admin's mode. `values` is null when nothing usable exists. */
export async function resolveCredentials(db: SupabaseClient, accountId: string, id: string): Promise<Resolved> {
  const fields = SPECS[id]
  if (!fields) return { mode: 'platform', source: null, values: null }
  const mode = await keyModeFor(id, db)
  if (mode !== 'platform') {
    const own = ownValues(await ownRow(db, accountId, id), fields)
    if (own) return { mode, source: 'customer', values: own }
    if (mode === 'customer') return { mode, source: null, values: null }
  }
  const platform: Record<string, string> = {}
  for (const f of fields) {
    const v = await metaValue(f.platformKey, db).catch(() => undefined)
    if (!v) return { mode, source: null, values: null }
    platform[f.name] = v
  }
  return { mode, source: 'platform', values: platform }
}

/** What the credentials panel shows: the mode, whether the platform has keys, and the workspace's saved hints (never values). */
export async function credentialStatus(db: SupabaseClient, accountId: string, id: string) {
  const fields = SPECS[id] ?? []
  const mode = await keyModeFor(id, db)
  const row = await ownRow(db, accountId, id)
  const own = ownValues(row, fields) !== null
  let platform = true
  for (const f of fields) if (!(await metaValue(f.platformKey, db).catch(() => undefined))) platform = false
  return {
    mode,
    platform,
    own,
    fields: fields.map((f) => ({ name: f.name, secret: f.secret, value: f.secret ? null : (row?.values?.[f.name] ?? null), hint: f.secret ? (row?.secret_hints?.[f.name] ?? null) : null })),
  }
}

/** Save (merge) the workspace's own keys. Empty values keep what is stored. Returns an error message for bad input. */
export async function saveOwnCredentials(db: SupabaseClient, accountId: string, userId: string, id: string, input: Record<string, string>): Promise<string | null> {
  const fields = SPECS[id]
  if (!fields) return 'This integration does not take your own keys.'
  const existing = await ownRow(db, accountId, id)
  let secrets: Record<string, string> = {}
  try {
    if (existing?.secrets) secrets = JSON.parse(decrypt(existing.secrets)) as Record<string, string>
  } catch {
    secrets = {}
  }
  const values: Record<string, string> = { ...(existing?.values ?? {}) }
  for (const f of fields) {
    const v = (input[f.name] ?? '').trim()
    if (!v) continue
    if (f.pattern && !f.pattern.test(v)) return `${f.name.replace('_', ' ')} does not look right.`
    if (f.secret) secrets[f.name] = v
    else values[f.name] = v
  }
  const missing = fields.find((f) => !(f.secret ? secrets[f.name] : values[f.name]))
  if (missing) return `Enter the ${missing.name.replace('_', ' ')}.`
  const sealed = sealSecrets(secrets)
  const { error } = await db
    .from('integration_credentials')
    .upsert({ account_id: accountId, integration_id: id, secrets: sealed.secrets, secret_hints: sealed.secret_hints, values, updated_by: userId }, { onConflict: 'account_id,integration_id' })
  return error ? 'Could not save your keys.' : null
}

export async function removeOwnCredentials(db: SupabaseClient, accountId: string, id: string): Promise<void> {
  await db.from('integration_credentials').delete().eq('account_id', accountId).eq('integration_id', id)
}
