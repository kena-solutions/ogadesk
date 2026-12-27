import type { SupabaseClient } from '@supabase/supabase-js'

import { EmailDomainError } from '@/lib/channels/email/domains'

import { normalizeDoc, type Block } from './blocks'

// Blocks and sections a workspace saves from the email editor to use again. Service-role client, account already authorised.

export interface SavedBlocks {
  id: string
  name: string
  blocks: Block[]
}

export const MAX_SAVED = 50
const MAX_PER_SAVE = 20

/** What a client sent as the blocks to save: only valid blocks, at most 20, or null when none are left. */
export function cleanSaved(input: unknown): Block[] | null {
  const list = Array.isArray(input) ? input.slice(0, MAX_PER_SAVE) : null
  const doc = list ? normalizeDoc({ blocks: list }) : null
  return doc && doc.blocks.length ? doc.blocks : null
}

export async function listSavedBlocks(db: SupabaseClient, accountId: string): Promise<SavedBlocks[]> {
  const { data, error } = await db.from('email_saved_blocks').select('id, name, blocks').eq('account_id', accountId).order('created_at', { ascending: false }).limit(MAX_SAVED)
  if (error) throw new Error(`Could not read the saved blocks: ${error.message}`)
  return ((data ?? []) as { id: string; name: string; blocks: unknown }[]).flatMap((r) => {
    const blocks = cleanSaved(r.blocks)
    return blocks ? [{ id: r.id, name: r.name, blocks }] : []
  })
}

export async function saveBlocks(db: SupabaseClient, accountId: string, userId: string, name: unknown, blocks: unknown): Promise<SavedBlocks> {
  const label = typeof name === 'string' ? name.replace(/[\r\n\t\u0000]+/g, ' ').trim().slice(0, 80) : ''
  const clean = cleanSaved(blocks)
  if (!label || !clean) throw new EmailDomainError('invalid', 400)
  const { count } = await db.from('email_saved_blocks').select('id', { count: 'exact', head: true }).eq('account_id', accountId)
  if ((count ?? 0) >= MAX_SAVED) throw new EmailDomainError('limit', 409)
  const { data, error } = await db.from('email_saved_blocks').insert({ account_id: accountId, name: label, blocks: clean, created_by: userId }).select('id, name').single()
  if (error || !data) throw new Error(`Could not save the blocks: ${error?.message ?? 'unknown'}`)
  return { id: (data as { id: string }).id, name: label, blocks: clean }
}

export async function removeSavedBlocks(db: SupabaseClient, accountId: string, id: string): Promise<void> {
  const { error } = await db.from('email_saved_blocks').delete().eq('account_id', accountId).eq('id', id)
  if (error) throw new Error(`Could not remove the saved blocks: ${error.message}`)
}
