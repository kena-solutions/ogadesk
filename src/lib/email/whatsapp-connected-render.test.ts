import { describe, expect, it } from 'vitest'
import { renderEmail } from './render'

describe('whatsapp_connected email', () => {
  it('names the number in every language without leftover placeholders', async () => {
    for (const locale of ['en', 'fr', 'es', 'pt', 'ko', 'ar', 'hi', 'id', 'sw']) {
      const e = await renderEmail('whatsapp_connected', locale, { name: 'Ada', number: '+234 800 000 0000' })
      expect(e.text, locale).toContain('+234 800 000 0000')
      expect(e.text).not.toMatch(/\{\w+\}/)
      expect(e.html).toContain('/dashboard')
    }
  })
})
