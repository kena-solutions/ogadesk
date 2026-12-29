import { describe, expect, it } from 'vitest'

import { prefillFromUrl } from '@/components/public-chat/public-chat'
import { besideLauncher } from '@/components/support/position'
import { isFeatureEnabled } from '@/lib/features/use-cases'

import { appVisitorId, clearSupportChat, platformFrameUrl, showsSiteChat } from './platform-forms'

const store = () => {
  const m = new Map<string, string>()
  return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) }
}
const CHAT = 'ogadesk:chat:b197e3da47632246'

describe('our own forms and chat', () => {
  it('fills in what we know, and the chat reads it back', () => {
    const url = platformFrameUrl('supportChat', { name: 'Ada Obi', email: 'ada+a@example.com', phone: '+2348012345678' })
    expect(url.startsWith('https://ogadesk.com/embed/chat/b197e3da47632246?')).toBe(true)
    const search = new URL(url).search
    expect([prefillFromUrl('name', search), prefillFromUrl('email', search), prefillFromUrl('phone', search)]).toEqual(['Ada Obi', 'ada+a@example.com', '+2348012345678'])
    expect(platformFrameUrl('feedback', { name: null })).toBe('https://ogadesk.com/embed/f/fbb58afe557a3c7c')
  })

  it('shows the bubble on the website only', () => {
    for (const p of ['/', '/fr', '/fr/blog/x', '/pricing'.replace('pricing', 'talk-to-sales'), '/docs/api', '/templates', '/privacy']) expect(showsSiteChat(p), p).toBe(true)
    for (const p of ['/f/abc', '/embed/chat/x', '/login', '/dashboard', '/inbox', '/forms', '/message-templates', '/join/t', null]) expect(showsSiteChat(p), String(p)).toBe(false)
  })

  it('keeps one secret visitor id per person and never hands on another person’s chat', () => {
    const s = store()
    let n = 0
    const next = () => `id-${++n}-abcdefgh`
    const a = appVisitorId(s, 'user-a', next)
    s.setItem(CHAT, '{}')
    expect(appVisitorId(s, 'user-a', next)).toBe(a)
    expect(s.m.has(CHAT)).toBe(true)
    expect(appVisitorId(s, 'user-b', next)).not.toBe(a)
    expect(s.m.has(CHAT)).toBe(false)
    s.setItem(CHAT, '{}')
    clearSupportChat(s)
    expect(s.m.has(CHAT)).toBe(false)
  })

  it('is for every use case', () => {
    for (const c of ['developer', 'support', 'sales', 'marketing']) {
      expect(isFeatureEnabled('action.supportChat', [c])).toBe(true)
      expect(isFeatureEnabled('action.sendFeedback', [c])).toBe(true)
    }
  })

  it('puts the support button beside the assistant, on whichever side has room', () => {
    expect(besideLauncher({ left: 500, top: 40 })).toEqual({ left: 444, top: 40 })
    expect(besideLauncher({ left: 8, top: 40 })).toEqual({ left: 64, top: 40 })
  })
})
