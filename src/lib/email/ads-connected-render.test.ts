import { describe, expect, it } from 'vitest'
import { renderEmail } from './render'

describe('ads_connected email', () => {
  it('lists the pairs in every language without leftover placeholders', async () => {
    for (const locale of ['en', 'fr', 'es', 'pt', 'ko', 'ar', 'hi', 'id', 'sw']) {
      for (const pairs of [['Store → Naira'], ['Store → Naira', 'Shop → Dollar']]) {
        const e = await renderEmail('ads_connected', locale, { name: 'Ada', pairs })
        for (const p of pairs) expect(e.text, locale).toContain(p)
        expect(e.text, locale).not.toMatch(/\{\w+|plural/)
        expect(e.html).toContain('/integrations/meta_ads')
      }
    }
  })
})
