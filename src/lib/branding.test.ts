import type { SupabaseClient } from '@supabase/supabase-js'
import { describe, expect, it, vi } from 'vitest'

import { showsBranding } from './branding'
import { brandingUrl } from './branding-link'
import { buildEmail, buildTemplateEmail } from './campaigns/content'

const allowed = vi.hoisted(() => vi.fn())
vi.mock('@/lib/billing/entitlements', () => ({ assertFeature: allowed }))

const db = (hide: boolean | 'error') =>
  ({
    from: () => {
      const q = { select: () => q, eq: () => q, maybeSingle: async () => { if (hide === 'error') throw new Error('down'); return { data: { hide_branding: hide } } } }
      return q
    },
  }) as unknown as SupabaseClient

describe('showsBranding', () => {
  it('hides only when switched off on a plan that allows it', async () => {
    allowed.mockResolvedValue(undefined)
    expect(await showsBranding(db(false), 'a')).toBe(true)
    expect(await showsBranding(db(true), 'a')).toBe(false)
    allowed.mockRejectedValue(new Error('locked'))
    expect(await showsBranding(db(true), 'a')).toBe(true)
    expect(await showsBranding(db('error'), 'a')).toBe(true)
  })
  it('tags the link with where it was clicked', () => {
    expect(brandingUrl('email', 'https://x.test')).toBe('https://x.test/?utm_source=email&utm_medium=powered_by')
  })
})

describe('the email footer', () => {
  const input = { subject: 'S', body: 'See https://a.test', businessName: 'Shop', siteUrl: 'https://x.test' }
  const designed = { subject: 'S', html: '<p><a href="https://a.test">a</a></p>', text: 'a', businessName: 'Shop', siteUrl: 'https://x.test' }
  it('is added to the html and the text only when asked, and is not a tracked link', () => {
    for (const [on, off] of [[buildEmail({ ...input, branding: true }), buildEmail(input)], [buildTemplateEmail({ ...designed, branding: true }), buildTemplateEmail(designed)]]) {
      expect(on!.html).toContain('href="https://x.test/?utm_source=email&amp;utm_medium=powered_by"')
      expect(on!.text).toContain('Powered by OgaDesk: https://x.test/?utm_source=email&utm_medium=powered_by')
      expect(on!.links).toEqual(['https://a.test'])
      expect(off!.html + off!.text).not.toContain('Powered by')
    }
  })
})
