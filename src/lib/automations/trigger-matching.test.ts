import { describe, expect, it } from 'vitest'

import type { Automation } from '@/types'

import { triggerMatches } from './engine'

const automation = (trigger_type: string, trigger_config: Record<string, unknown> = {}) => ({ trigger_type, trigger_config }) as unknown as Automation

describe('channels on triggers', () => {
  it('unset means WhatsApp and website chat, never email', () => {
    const a = automation('new_message_received')
    expect(triggerMatches(a, {})).toBe(true)
    expect(triggerMatches(a, { channel: 'web_chat' })).toBe(true)
    expect(triggerMatches(a, { channel: 'email' })).toBe(false)
  })

  it('runs only on the picked channels', () => {
    const a = automation('first_inbound_message', { channels: ['email'] })
    expect(triggerMatches(a, { channel: 'email' })).toBe(true)
    expect(triggerMatches(a, { channel: 'whatsapp' })).toBe(false)
  })

  it('matches a keyword in the email subject or body', () => {
    const a = automation('keyword_match', { channels: ['email'], keywords: ['refund'], match_type: 'exact' })
    expect(triggerMatches(a, { channel: 'email', message_text: 'hello', email_subject: 'Refund' })).toBe(true)
    expect(triggerMatches(a, { channel: 'email', message_text: 'hello', email_subject: 'Order' })).toBe(false)
  })
})

describe('tags and assignment', () => {
  it('fires for any picked tag, and still reads a single saved tag', () => {
    expect(triggerMatches(automation('tag_added', { tag_ids: ['a', 'b'] }), { tag_id: 'b' })).toBe(true)
    expect(triggerMatches(automation('tag_added', { tag_ids: ['a'] }), { tag_id: 'b' })).toBe(false)
    expect(triggerMatches(automation('tag_added', { tag_id: 'b' }), { tag_id: 'b' })).toBe(true)
  })

  it('can be limited to one teammate', () => {
    expect(triggerMatches(automation('conversation_assigned'), { agent_id: 'u1' })).toBe(true)
    expect(triggerMatches(automation('conversation_assigned', { agent_id: 'u1' }), { agent_id: 'u2' })).toBe(false)
  })
})
