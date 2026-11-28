import { describe, expect, it } from 'vitest'

import { chatNumber } from './chat-number'
import { formSettingsSchema, parseFormSettings } from './types'

describe('chatNumber (which number the WhatsApp chat opens)', () => {
  // Minimal stand-in for the whatsapp_config query: .from().select().eq('account_id').eq('id')?.limit()
  const rows = [
    { id: 'c1', display_phone_number: '+234 800 111' },
    { id: 'c2', display_phone_number: '+254 700 222' },
  ]
  const db = {
    from: () => {
      let id: string | undefined
      const q = {
        select: () => q,
        eq: (col: string, val: string) => {
          if (col === 'id') id = val
          return q
        },
        limit: async () => ({ data: id ? rows.filter((r) => r.id === id) : rows }),
      }
      return q
    },
  } as never
  const base = (success: Record<string, unknown>, extra: Record<string, unknown> = {}) => parseFormSettings({ success: { action: 'whatsapp', ...success }, ...extra })

  it('a number typed by hand wins', async () => {
    expect(await chatNumber(db, 'a', base({ whatsappNumber: '2348031234567', whatsappConfigId: '11111111-1111-4111-8111-111111111111' }))).toBe('2348031234567')
  })
  it('falls back to the first connected number when nothing is chosen', async () => {
    expect(await chatNumber(db, 'a', base({}))).toBe('+234 800 111')
  })
  it('a deleted connection falls back to the default', async () => {
    expect(await chatNumber(db, 'a', base({ whatsappConfigId: '22222222-2222-4222-8222-222222222222' }))).toBe('+234 800 111')
  })
  it('the manual number must be digits with a country code', () => {
    expect(formSettingsSchema.safeParse({ success: { action: 'whatsapp', whatsappNumber: '+2348031234567' } }).success).toBe(false)
    expect(formSettingsSchema.safeParse({ success: { action: 'whatsapp', whatsappNumber: '12' } }).success).toBe(false)
    expect(formSettingsSchema.safeParse({ success: { action: 'whatsapp', whatsappNumber: '2348031234567' } }).success).toBe(true)
  })
})
