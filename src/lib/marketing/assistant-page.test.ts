import { describe, expect, it } from 'vitest'

import { footerColumns, ASSISTANT_LINK_KEY } from '@/components/footer-links'
import { ASSISTANT_PAGE_PATH, assistantMarketingPage } from './assistant-page'

describe('assistant marketing page', () => {
  it('uses whatever name the admin set, everywhere it names the assistant', () => {
    const p = assistantMarketingPage('Ada')
    const text = JSON.stringify(p)
    expect(p.h1).toContain('Ada')
    expect(p.metaTitle).toContain('Ada')
    expect(text).not.toContain('Oga ')
    expect(assistantMarketingPage('Zuri').h1).toContain('Zuri')
  })

  it('is a valid solutions page with unique-ish sections', () => {
    const p = assistantMarketingPage('Ada')
    expect(p.kind).toBe('solutions')
    expect(p.problems).toHaveLength(3)
    expect(p.steps).toHaveLength(3)
    expect(p.faq.length).toBeGreaterThan(2)
  })

  it('is linked from the footer product column to the same path', () => {
    const link = footerColumns((p) => p).find((c) => c.title === 'product')!.links.find((l) => l.key === ASSISTANT_LINK_KEY)
    expect(link?.href).toBe(ASSISTANT_PAGE_PATH)
  })
})
