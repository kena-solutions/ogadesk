import { describe, expect, it } from 'vitest'

import { isLiveChatForm } from '@/lib/chat/http'
import { EMBED_SCRIPT } from './embed-script'
import { getFormTemplate } from './templates'
import { TEMPLATE_SLUGS } from './template-slugs'
import { formSettingsSchema, parseFormSettings } from './types'

describe('support_chat template', () => {
  const tpl = getFormTemplate('support_chat')!

  it('is a support button in live-chat mode with the chat wording and an optional phone', () => {
    expect(tpl.kind).toBe('support')
    expect(tpl.settings.widget?.mode).toBe('live_chat')
    expect(tpl.settings.widget?.icon).toBe('chat')
    expect(tpl.settings.chat?.greeting).toBeTruthy()
    expect(tpl.settings.chat?.offlineText).toBeTruthy()
    expect(tpl.settings.chat?.showOnlineBadge).toBe(true)
    const phone = tpl.fields.find((f) => f.kind === 'phone')
    expect(phone?.required).toBe(false)
    expect(tpl.fields.find((f) => f.kind === 'message')?.required).toBe(true)
  })
  it('is offered in the template list, and the WhatsApp support template stays WhatsApp', () => {
    expect(TEMPLATE_SLUGS).toContain('support_chat')
    expect(getFormTemplate('support')!.settings.widget?.mode).toBe('whatsapp')
  })
})

describe('widget.mode and settings.chat', () => {
  it('default to WhatsApp, and reject unknown modes or keys', () => {
    expect(formSettingsSchema.parse({ widget: {} }).widget?.mode).toBe('whatsapp')
    expect(formSettingsSchema.safeParse({ widget: { mode: 'sms' } }).success).toBe(false)
    expect(formSettingsSchema.safeParse({ chat: { evil: true } }).success).toBe(false)
  })
  it('isLiveChatForm only accepts a support button switched to live chat', () => {
    const settings = { widget: { mode: 'live_chat' } }
    expect(isLiveChatForm({ kind: 'support', settings })).toBe(true)
    expect(isLiveChatForm({ kind: 'lead', settings })).toBe(false)
    expect(isLiveChatForm({ kind: 'support', settings: { widget: { mode: 'whatsapp' } } })).toBe(false)
    expect(isLiveChatForm({ kind: 'support', settings: {} })).toBe(false)
    expect(parseFormSettings(settings).widget?.mode).toBe('live_chat')
  })
})

describe('embed script', () => {
  it('opens the chat page in live-chat mode and keeps the form page for WhatsApp mode and the editor preview', () => {
    expect(EMBED_SCRIPT).toContain('/embed/chat/')
    expect(EMBED_SCRIPT).toContain("mode === 'live_chat'")
    expect(EMBED_SCRIPT).toMatch(/chat && !PREVIEW \? '\/embed\/chat\/' : '\/embed\/f\/'/)
  })
})

describe('live-chat FAQs in settings', () => {
  it('accepts up to 30 FAQs and tolerates blank rows and rejects oversized ones', async () => {
    const { formSettingsSchema } = await import('./types')
    const ok = formSettingsSchema.safeParse({ chat: { faqs: [{ id: 'a', question: 'Q?', answer: 'A.', category: 'Billing' }], showFaq: true } })
    expect(ok.success).toBe(true)
    // A half-typed row must still parse, or the editor would reset every setting to its default.
    expect(formSettingsSchema.safeParse({ chat: { faqs: [{ id: 'a', question: '', answer: '' }] } }).success).toBe(true)
    expect(formSettingsSchema.safeParse({ chat: { faqs: Array.from({ length: 31 }, (_, i) => ({ id: `f${i}`, question: 'Q', answer: 'A' })) } }).success).toBe(false)
    expect(formSettingsSchema.safeParse({ chat: { faqs: [{ id: 'a', question: 'Q', answer: 'x'.repeat(2001) }] } }).success).toBe(false)
  })
})
