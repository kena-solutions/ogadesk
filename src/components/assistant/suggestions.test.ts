import { describe, expect, it } from 'vitest'

import { suggestionsFor } from './assistant-chat'

describe('suggestionsFor', () => {
  it('leads with chips for the picked use case', () => {
    expect(suggestionsFor(['developer']).slice(0, 2)).toEqual(['suggestDevKey', 'suggestDevWebhook'])
    expect(suggestionsFor(['sales'])[0]).toBe('suggestSalesPipeline')
  })
  it('mixes several use cases and never exceeds five', () => {
    const s = suggestionsFor(['support', 'marketing', 'sales'])
    expect(s).toHaveLength(5)
    expect(s).toContain('suggestSupportAgent')
    expect(s).toContain('suggestMarketingBroadcast')
  })
  it('falls back to general chips with none picked', () => {
    expect(suggestionsFor([])).toEqual(['suggestCreateForm', 'suggestInvite', 'suggestSummary'])
    expect(suggestionsFor(null)).toEqual(['suggestCreateForm', 'suggestInvite', 'suggestSummary'])
  })
})
