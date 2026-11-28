// The assistant's API key: one hidden, managed key per (workspace, person). Found or created on first use, never shown
// to the browser, and its scopes are re-derived from the person's current role every time, so promotions, demotions and
// removals take effect immediately. Everything the assistant does then goes through the same /api/v1 scope checks,
// plan gates and per-key rate limit as any other API caller.
import type { SupabaseClient } from '@supabase/supabase-js'

import { generateApiKey } from '@/lib/api-keys/keys'
import { readKeySecret, storeKeySecret } from '@/lib/api-keys/secrets'
import type { AccountRole } from '@/lib/auth/roles'
import { assistantScopesForRole, sameScopes } from './scopes'

export const ASSISTANT_KEY_NAME = 'Assistant (managed)'

interface KeyRow { id: string; scopes: string[] }

async function findLive(db: SupabaseClient, accountId: string, userId: string): Promise<KeyRow | null> {
  const { data } = await db
    .from('api_keys')
    .select('id, scopes')
    .eq('account_id', accountId)
    .eq('created_by', userId)
    .eq('managed_by', 'assistant')
    .is('revoked_at', null)
    .maybeSingle()
  return (data as KeyRow | null) ?? null
}

async function mint(db: SupabaseClient, accountId: string, userId: string, scopes: string[]): Promise<string> {
  const key = generateApiKey()
  const { data, error } = await db
    .from('api_keys')
    .insert({
      account_id: accountId, created_by: userId, name: ASSISTANT_KEY_NAME, key_prefix: key.prefix, key_hash: key.hash,
      scopes, managed_by: 'assistant',
    })
    .select('id')
    .single()
  if (error || !data) {
    // Two tabs asked at once: the other one won the unique index, so use its key.
    if (error?.code === '23505') {
      const row = await findLive(db, accountId, userId)
      const secret = row ? await readKeySecret(accountId, row.id) : null
      if (secret) return secret
    }
    throw new Error(`assistant key: ${error?.message ?? 'could not be created'}`)
  }
  if (!(await storeKeySecret(accountId, (data as { id: string }).id, key.plaintext))) {
    // Without a stored copy the key could not be used again; do not leave an unusable row behind.
    await db.from('api_keys').update({ revoked_at: new Date().toISOString() }).eq('id', (data as { id: string }).id)
    throw new Error('assistant key: could not store the key')
  }
  return key.plaintext
}

/** The plaintext key the assistant acts with for this person, created if needed. Server-side only. */
export async function getAssistantKey(db: SupabaseClient, accountId: string, userId: string, role: AccountRole): Promise<{ key: string; scopes: string[] }> {
  const scopes: string[] = assistantScopesForRole(role)
  const row = await findLive(db, accountId, userId)
  if (row) {
    const secret = await readKeySecret(accountId, row.id)
    if (secret) {
      if (!sameScopes(row.scopes, scopes)) await db.from('api_keys').update({ scopes }).eq('id', row.id)
      return { key: secret, scopes }
    }
    // The stored copy is missing or unreadable (rotated ENCRYPTION_KEY): replace the key.
    await db.from('api_keys').update({ revoked_at: new Date().toISOString() }).eq('id', row.id)
  }
  return { key: await mint(db, accountId, userId, scopes), scopes }
}
