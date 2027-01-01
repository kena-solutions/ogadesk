import { describe, expect, it } from 'vitest'

import { adviseAds } from './advice'
import type { CampaignItem } from './report'

const campaign: CampaignItem = {
  id: 'row-1', network: 'meta', campaignId: '99', name: 'Gym January', status: 'ended', switchedOn: true, objective: 'OUTCOME_ENGAGEMENT',
  startsAt: null, endsAt: null, currency: 'NGN', spend: 5000, impressions: 4000, clicks: 40, leads: 4, sales: 1, revenue: 20000,
  costPerLead: 1250, return: 4, rated: { rating: 'scale', reason: 'returnHigh', values: { value: 4 } },
}

describe('adviseAds', () => {
  it('sends the names and numbers only, in the reader’s language, and returns plain text', async () => {
    const sent: string[] = []
    const text = await adviseAds({} as never, 'a1', [campaign], { range: '30d', locale: 'fr' }, async (system, user) => {
      sent.push(system, user)
      return '## Gym January\n**Spend more** on it.'
    })
    expect(text).toBe('Gym January\nSpend more on it.')
    expect(sent[0]).toContain('Français')
    const data = JSON.parse(sent[1])
    expect(data.period).toBe('last 30 days')
    expect(data.campaigns[0]).toMatchObject({ name: 'Gym January', spend: 5000, leads: 4, rating: 'scale' })
    expect(sent[1]).not.toContain('row-1')
  })

  it('refuses an empty answer', async () => {
    await expect(adviseAds({} as never, 'a1', [campaign], { range: 'all', locale: 'en' }, async () => '```\n```')).rejects.toMatchObject({ code: 'ai_bad_output' })
  })
})
