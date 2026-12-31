import { beforeEach, describe, expect, it, vi } from 'vitest'

const pause = vi.hoisted(() => vi.fn())
vi.mock('@/lib/ai/pause', () => ({ pauseAiForHumanReply: pause }))
const find = vi.hoisted(() => vi.fn())
vi.mock('@/lib/contacts/dedupe', () => ({ findExistingContact: find }))

import { handleCoexistenceWebhookChange } from './coexistence-webhook'

type Row = Record<string, unknown>
/** A tiny fake of the tables the handler touches. */
function fakeDb(opts: { byUserId?: Row | null; insertError?: boolean } = {}) {
  const log = { contactInserts: [] as Row[], contactUpdates: [] as Row[], messages: [] as Row[], convUpdates: [] as Row[] }
  const from = (table: string) => {
    const q: Record<string, unknown> = {}
    const chain = () => q
    Object.assign(q, {
      select: chain, eq: chain, order: chain, limit: chain,
      maybeSingle: async () => {
        if (table === 'whatsapp_config') return { data: { id: 'cfg', account_id: 'acc', user_id: 'owner' }, error: null }
        if (table === 'contacts') return { data: opts.byUserId ?? null, error: null }
        if (table === 'conversations') return { data: { id: 'conv' }, error: null }
        return { data: null, error: null }
      },
      insert: (row: Row) => {
        if (table === 'contacts') log.contactInserts.push(row)
        return { select: () => ({ single: async () => (opts.insertError ? { data: null, error: { message: 'dup' } } : { data: { id: 'new', ...row }, error: null }) }) }
      },
      update: (row: Row) => {
        if (table === 'contacts') log.contactUpdates.push(row)
        if (table === 'conversations') log.convUpdates.push(row)
        return { eq: async () => ({ error: null }) }
      },
      upsert: async (row: Row) => { log.messages.push(row); return { error: null } },
    })
    return q
  }
  return { db: { from } as never, log }
}

const echo = (over: Record<string, unknown>, contacts: unknown[] = []) => ({
  field: 'smb_message_echoes',
  value: { metadata: { phone_number_id: 'pn' }, contacts, message_echoes: [{ id: 'wamid.1', timestamp: '1760000000', text: { body: 'Hello' }, ...over }] },
})

beforeEach(() => { pause.mockReset(); find.mockReset(); vi.spyOn(console, 'error').mockImplementation(() => undefined) })

describe('smb_message_echoes', () => {
  it('lands in the thread of a contact saved in another phone format (no second contact)', async () => {
    find.mockResolvedValue({ id: 'c1', phone: '+234 814 270 0835' })
    const { db, log } = fakeDb()
    await handleCoexistenceWebhookChange(echo({ to: '2348142700835' }), db)
    expect(find).toHaveBeenCalledWith(db, 'acc', '2348142700835')
    expect(log.contactInserts).toHaveLength(0)
    expect(log.messages[0]).toMatchObject({ conversation_id: 'conv', sender_type: 'agent', source: 'whatsapp_app', content_text: 'Hello', message_id: 'wamid.1' })
    expect(pause).toHaveBeenCalledWith(db, 'conv')
  })

  it('finds a username customer by their business-scoped id when no number is sent', async () => {
    const { db, log } = fakeDb({ byUserId: { id: 'c2', phone: '', wa_user_id: 'NG.1234567890' } })
    await handleCoexistenceWebhookChange(echo({ to_user_id: 'NG.1234567890' }), db)
    expect(find).not.toHaveBeenCalled()
    expect(log.contactInserts).toHaveLength(0)
    expect(log.messages).toHaveLength(1)
  })

  it('stamps the id on a phone contact and fills a missing phone', async () => {
    find.mockResolvedValue({ id: 'c3', phone: '' })
    const { db, log } = fakeDb()
    await handleCoexistenceWebhookChange(echo({ to: '2348142700835', to_user_id: 'NG.1234567890' }), db)
    expect(log.contactUpdates[0]).toEqual({ wa_user_id: 'NG.1234567890', phone: '2348142700835' })
  })

  it('creates one contact for a person we have never seen', async () => {
    find.mockResolvedValue(null)
    const { db, log } = fakeDb()
    await handleCoexistenceWebhookChange(echo({ to: '2348142700835' }, [{ wa_id: '2348142700835', profile: { name: 'Ada' } }]), db)
    expect(log.contactInserts).toEqual([expect.objectContaining({ phone: '2348142700835', name: 'Ada', account_id: 'acc' })])
    expect(log.messages).toHaveLength(1)
  })

  it('re-resolves after losing a creation race instead of dropping the reply', async () => {
    find.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 'raced', phone: '2348142700835' })
    const { db, log } = fakeDb({ insertError: true })
    await handleCoexistenceWebhookChange(echo({ to: '2348142700835' }), db)
    expect(log.messages).toHaveLength(1)
  })

  it('says so, without the number or the text, when it cannot tell who the reply was for', async () => {
    const { db, log } = fakeDb()
    await handleCoexistenceWebhookChange(echo({}), db)
    expect(log.messages).toHaveLength(0)
    const text = JSON.stringify((console.error as unknown as { mock: { calls: unknown[][] } }).mock.calls)
    expect(text).toContain('wamid.1')
    expect(text).not.toContain('Hello')
  })

  it('keeps a photo or voice note as a placeholder instead of an empty bubble', async () => {
    find.mockResolvedValue({ id: 'c1', phone: '2348142700835' })
    const { db, log } = fakeDb()
    await handleCoexistenceWebhookChange(echo({ to: '2348142700835', type: 'audio', text: undefined }), db)
    expect(log.messages[0]).toMatchObject({ content_text: '[audio]' })
    expect(log.convUpdates[0]).toMatchObject({ last_message_text: '[audio]' })
  })
})
