import { describe, expect, it } from 'vitest'
import { FORM_TYPES } from './form-types'
import { MARKETING_PAGES } from './pages'
import { TEMPLATE_SLUGS } from '@/lib/forms/template-slugs'

describe('form types gallery', () => {
  it('links every form to an existing solutions page', () => {
    for (const f of FORM_TYPES) expect(MARKETING_PAGES.some((p) => p.kind === 'solutions' && p.slug === f.solutionSlug)).toBe(true)
  })
  it('covers every starter form except Blank', () => {
    expect(FORM_TYPES.map((f) => f.id).sort()).toEqual(TEMPLATE_SLUGS.filter((s) => s !== 'blank').sort())
  })
})
