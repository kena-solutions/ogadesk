import { describe, expect, it } from 'vitest'

import { buildAdsReport } from './report'

describe('buildAdsReport', () => {
  it('sums spend per campaign, attributes Meta conversations once per ad, and computes cost per conversation', () => {
    const rows = [
      { network: 'meta', campaign_id: 'c1', campaign_name: 'Promo', ad_id: 'a1', spend: '10', currency: 'NGN', impressions: 100, clicks: 5 },
      { network: 'meta', campaign_id: 'c1', campaign_name: 'Promo', ad_id: 'a1', spend: '20', currency: 'NGN', impressions: 100, clicks: 5 }, // same ad, next day
      { network: 'meta', campaign_id: 'c1', campaign_name: 'Promo', ad_id: 'a2', spend: '10', currency: 'NGN', impressions: 50, clicks: 1 },
      { network: 'tiktok', campaign_id: 't1', campaign_name: 'Reels', ad_id: 't-a', spend: '7', currency: 'USD', impressions: 10, clicks: 1 },
    ]
    const r = buildAdsReport(rows, new Map([['a1', 3], ['a2', 1]]))
    const promo = r.campaigns.find((c) => c.campaign_id === 'c1')!
    expect(promo).toMatchObject({ spend: 40, conversations: 4, costPerConversation: 10, clicks: 11 })
    expect(r.campaigns.find((c) => c.network === 'tiktok')).toMatchObject({ conversations: 0, costPerConversation: null })
    expect(r.totals.map((t) => t.currency).sort()).toEqual(['NGN', 'USD'])
  })
})
