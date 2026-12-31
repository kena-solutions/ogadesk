// The built-in "OgaDesk" integration: the workspace's own MCP tools, offered to its AI agents without a URL or key to
// copy. Listed and run inside the app (no HTTP call to ourselves), through a hidden API key the workspace owns, so the
// same scope checks, rate limits and plan gates as the public MCP server apply.
import type { SupabaseClient } from '@supabase/supabase-js'

import { generateApiKey } from '@/lib/api-keys/keys'
import { readKeySecret, storeKeySecret } from '@/lib/api-keys/secrets'
import { assistantScopesForRole, sameScopes } from '@/lib/assistant/scopes'
import type { McpTool } from '@/lib/ai/tools/executors/mcp'

export const OGADESK_BUILTIN = 'ogadesk'
export const OGADESK_KEY_NAME = 'OgaDesk tools (managed)'

/**
 * The only tools switched on when OgaDesk is added. The AI talks to customers, so a tool belongs here only if its
 * answer holds no contact, conversation, team or billing data. Everything else, including tools added in later
 * releases, starts off.
 */
export const OGADESK_DEFAULT_ON: ReadonlySet<string> = new Set(['list_forms', 'list_channels'])

export function isOgadesk(integration: { config?: Record<string, unknown> | null }): boolean {
  return integration.config?.builtin === OGADESK_BUILTIN
}

async function liveKey(db: SupabaseClient, accountId: string): Promise<{ id: string; scopes: string[] } | null> {
  const { data } = await db.from('api_keys').select('id, scopes').eq('account_id', accountId).eq('managed_by', 'integration').is('revoked_at', null).maybeSingle()
  return (data as { id: string; scopes: string[] } | null) ?? null
}

export async function revokeOgadeskKey(db: SupabaseClient, accountId: string): Promise<void> {
  await db.from('api_keys').update({ revoked_at: new Date().toISOString() }).eq('account_id', accountId).eq('managed_by', 'integration').is('revoked_at', null)
}

/** The plaintext key, created (owned by the workspace owner) if needed. Server-side only. */
export async function getOgadeskKey(db: SupabaseClient, accountId: string): Promise<{ key: string; scopes: string[] }> {
  const scopes: string[] = assistantScopesForRole('admin')
  const row = await liveKey(db, accountId)
  if (row) {
    const secret = await readKeySecret(accountId, row.id)
    if (secret) {
      if (!sameScopes(row.scopes, scopes)) await db.from('api_keys').update({ scopes }).eq('id', row.id)
      return { key: secret, scopes }
    }
    await revokeOgadeskKey(db, accountId) // the stored copy is unreadable: replace it
  }
  const { data: account } = await db.from('accounts').select('owner_user_id').eq('id', accountId).single()
  const key = generateApiKey()
  const { data, error } = await db
    .from('api_keys')
    .insert({ account_id: accountId, created_by: account?.owner_user_id, name: OGADESK_KEY_NAME, key_prefix: key.prefix, key_hash: key.hash, scopes, managed_by: 'integration' })
    .select('id')
    .single()
  if (error || !data) {
    // Two requests at once: the other one won the unique index.
    const other = error?.code === '23505' ? await liveKey(db, accountId) : null
    const secret = other ? await readKeySecret(accountId, other.id) : null
    if (secret) return { key: secret, scopes }
    throw new Error(`OgaDesk key: ${error?.message ?? 'could not be created'}`)
  }
  if (!(await storeKeySecret(accountId, (data as { id: string }).id, key.plaintext))) {
    await revokeOgadeskKey(db, accountId)
    throw new Error('OgaDesk key: could not store the key')
  }
  return { key: key.plaintext, scopes }
}

async function connect(db: SupabaseClient, accountId: string) {
  const { key, scopes } = await getOgadeskKey(db, accountId)
  const { count } = await db.from('whatsapp_config').select('id', { count: 'exact', head: true }).eq('account_id', accountId)
  // Imported on use: the MCP server pulls in the whole public API, which itself reaches the tool registry.
  const { connectWorkspaceTools } = await import('@/lib/assistant/mcp-bridge')
  return connectWorkspaceTools(key, scopes, { hasWhatsAppConnection: (count ?? 0) > 0 })
}

export async function listOgadeskTools(db: SupabaseClient, accountId: string): Promise<McpTool[]> {
  const conn = await connect(db, accountId)
  try {
    return conn.tools as unknown as McpTool[]
  } finally {
    await conn.close()
  }
}

export async function callOgadeskTool(db: SupabaseClient, accountId: string, name: string, args: Record<string, unknown>): Promise<{ text: string; isError: boolean }> {
  const conn = await connect(db, accountId)
  try {
    const r = await conn.call(name, args)
    return { text: r.text, isError: r.isError }
  } finally {
    await conn.close()
  }
}
