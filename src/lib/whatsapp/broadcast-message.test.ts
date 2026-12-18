import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const findOrCreate = vi.fn(async () => ({ id: 'conv-1', created: true }))
const applyStatuses = vi.fn(async () => {})
vi.mock('@/lib/whatsapp/resolve-conversation', () => ({ findOrCreateConversationRow: findOrCreate }))
vi.mock('@/lib/whatsapp/message-status-sync', () => ({ applyPendingMessageStatuses: applyStatuses }))
vi.mock('@/lib/flows/admin-client', () => ({ supabaseAdmin: () => ({}) }))

const { recordBroadcastMessage } = await import('./broadcast-message')

function fakeDb(insertError: { code: string; message: string } | null = null) {
  const inserted: Record<string, unknown>[] = []
  const updated: Record<string, unknown>[] = []
  const db = {
    from: (table: string) => ({
      insert: async (row: Record<string, unknown>) => {
        inserted.push({ table, ...row })
        return { error: insertError }
      },
      update: (patch: Record<string, unknown>) => {
        updated.push({ table, ...patch })
        const chain = { eq: () => chain, then: (r: (v: unknown) => unknown) => r({ error: null }) }
        return chain
      },
    }),
  } as unknown as SupabaseClient
  return { db, inserted, updated }
}

const message = {
  accountId: 'a1', contactId: 'c1', userId: 'u1', configId: 'cfg-1', templateName: 'welcome',
  templateRow: { body_text: 'Hello {{1}}' } as never, params: ['Ada'], waMessageId: 'wamid.1',
}

beforeEach(() => vi.clearAllMocks())

describe('recordBroadcastMessage', () => {
  it('saves the rendered message in a chat that starts closed if new, without touching its status', async () => {
    const { db, inserted, updated } = fakeDb()
    await recordBroadcastMessage(db, message)
    expect(findOrCreate).toHaveBeenCalledWith(db, 'a1', 'c1', 'u1', { whatsappConfigId: 'cfg-1', quiet: true })
    expect(inserted[0]).toMatchObject({ table: 'messages', conversation_id: 'conv-1', content_text: 'Hello Ada', message_id: 'wamid.1', status: 'sent' })
    expect(updated[0]).toMatchObject({ table: 'conversations', last_message_text: 'Hello Ada' })
    expect(updated[0]).not.toHaveProperty('status')
    expect(applyStatuses).toHaveBeenCalled()
  })

  it('does nothing more when the message is already saved', async () => {
    const { db, updated } = fakeDb({ code: '23505', message: 'duplicate key' })
    await recordBroadcastMessage(db, message)
    expect(updated).toHaveLength(0)
  })

  it('never throws, because the message has already been sent', async () => {
    findOrCreate.mockRejectedValueOnce(new Error('database down'))
    await expect(recordBroadcastMessage(fakeDb().db, message)).resolves.toBeUndefined()
  })
})
