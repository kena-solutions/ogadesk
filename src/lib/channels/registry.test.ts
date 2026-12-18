import { describe, expect, it } from 'vitest'
import { CHANNELS, CHANNEL_IDS, channelCapabilities, channelOf, isChannelId, parseChannels, pickableChannels, visibleChannels } from './registry'

describe('channel registry', () => {
  it('has a definition for every id', () => {
    for (const id of CHANNEL_IDS) expect(CHANNELS[id].id).toBe(id)
  })
  it('treats rows without a channel (pre-086) as WhatsApp', () => {
    expect(channelOf({})).toBe('whatsapp')
    expect(channelOf({ channel: null })).toBe('whatsapp')
    expect(channelOf({ channel: 'carrier_pigeon' })).toBe('whatsapp')
    expect(channelOf({ channel: 'web_chat' })).toBe('web_chat')
    expect(channelOf(undefined)).toBe('whatsapp')
  })
  it('validates ids', () => {
    expect(isChannelId('web_chat')).toBe(true)
    expect(isChannelId('sms')).toBe(false)
    expect(isChannelId(undefined)).toBe(false)
  })
  it('WhatsApp has the 24h window and templates; web chat has neither', () => {
    expect(channelCapabilities('whatsapp')).toMatchObject({ templates: true, replyWindowHours: 24, voiceNotes: true })
    expect(channelCapabilities({ channel: 'web_chat' })).toMatchObject({ templates: false, replyWindowHours: null, voiceNotes: false })
    expect(channelCapabilities({ channel: 'web_chat' }).mediaKinds).toEqual(['image'])
  })
})

describe('opt-in rules', () => {
  const all = ['whatsapp', 'web_chat', 'email'] as const

  it('a channel is pickable only when shipped, offered and in the plan', () => {
    expect(pickableChannels({ available: ['whatsapp', 'web_chat'], offered: [...all], inPlan: ['whatsapp', 'email'] })).toEqual(['whatsapp'])
    expect(pickableChannels({ available: [...all], offered: ['email'], inPlan: [...all] })).toEqual(['email'])
  })

  it('never implies email for a workspace that has not picked', () => {
    expect(visibleChannels({ picked: [], pickable: [...all], connected: [] })).toEqual(['whatsapp', 'web_chat'])
  })

  it('shows only the pick, minus what can no longer be picked', () => {
    expect(visibleChannels({ picked: ['web_chat'], pickable: [...all], connected: [] })).toEqual(['web_chat'])
    expect(visibleChannels({ picked: ['whatsapp', 'email'], pickable: ['whatsapp'], connected: [] })).toEqual(['whatsapp'])
  })

  it('keeps a connected channel even when it is switched off or unpicked', () => {
    expect(visibleChannels({ picked: ['web_chat'], pickable: ['web_chat'], connected: ['whatsapp'] })).toEqual(['whatsapp', 'web_chat'])
  })

  it('parses a pick', () => {
    expect(parseChannels(['email', 'whatsapp', 'email'])).toEqual({ ok: true, channels: ['whatsapp', 'email'] })
    expect(parseChannels([]).ok).toBe(false)
    expect(parseChannels(['sms']).ok).toBe(false)
  })
})
