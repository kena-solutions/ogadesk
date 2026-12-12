import { describe, expect, it } from 'vitest'
import type { Conversation } from '@/types'
import { matchesChannelSelection } from './conversations'

const wa = (cfg: string | null) => ({ channel: 'whatsapp', whatsapp_config_id: cfg }) as unknown as Conversation
const chat = (form: string | null) => ({ channel: 'web_chat', form_id: form }) as unknown as Conversation

describe('matchesChannelSelection (union)', () => {
  it('empty selection matches everything', () => {
    expect(matchesChannelSelection(wa('a'), { channels: [], sourceIds: [] })).toBe(true)
    expect(matchesChannelSelection(chat('f'), { channels: [], sourceIds: [] })).toBe(true)
  })
  it('a whole channel matches all its threads and no other channel', () => {
    const sel = { channels: ['web_chat'] as const, sourceIds: [] }
    expect(matchesChannelSelection(chat('f'), sel)).toBe(true)
    expect(matchesChannelSelection(chat(null), sel)).toBe(true)
    expect(matchesChannelSelection(wa('a'), sel)).toBe(false)
  })
  it('a connection matches only its own threads', () => {
    const sel = { channels: [], sourceIds: ['a'] }
    expect(matchesChannelSelection(wa('a'), sel)).toBe(true)
    expect(matchesChannelSelection(wa('b'), sel)).toBe(false)
    expect(matchesChannelSelection(wa(null), sel)).toBe(false)
    expect(matchesChannelSelection(chat('a'), sel)).toBe(true) // ids are unique uuids; same id would be the same source
  })
  it('live chat + a WhatsApp number shows both, not their intersection', () => {
    const sel = { channels: ['web_chat'] as const, sourceIds: ['a'] }
    expect(matchesChannelSelection(chat('f'), sel)).toBe(true)
    expect(matchesChannelSelection(wa('a'), sel)).toBe(true)
    expect(matchesChannelSelection(wa('b'), sel)).toBe(false)
  })
  it('two widgets of the same channel are alternatives', () => {
    const sel = { channels: [], sourceIds: ['f1', 'f2'] }
    expect(matchesChannelSelection(chat('f1'), sel)).toBe(true)
    expect(matchesChannelSelection(chat('f2'), sel)).toBe(true)
    expect(matchesChannelSelection(chat('f3'), sel)).toBe(false)
  })
})
