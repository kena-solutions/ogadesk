import { describe, expect, it } from 'vitest'

import { rateCampaigns, type Rateable } from './rate'

const campaign = (x: Partial<Rateable>): Rateable => ({
  network: 'meta',
  currency: 'NGN',
  objective: 'OUTCOME_ENGAGEMENT',
  spend: 10_000,
  impressions: 5_000,
  clicks: 100,
  leads: 0,
  sales: 0,
  costPerLead: null,
  return: null,
  ...x,
})
const withLeads = (leads: number, spend = 10_000) => campaign({ spend, leads, costPerLead: spend / leads })
const verdict = (list: Rateable[]) => rateCampaigns(list).map((c) => [c.rated.rating, c.rated.reason])

describe('rateCampaigns', () => {
  it('judges by sales before anything else', () => {
    expect(verdict([campaign({ sales: 2, return: 3 }), campaign({ sales: 1, return: 1.2 }), campaign({ sales: 1, return: 0.4 })])).toEqual([
      ['scale', 'returnHigh'],
      ['keep', 'returnOk'],
      ['watch', 'returnLow'],
    ])
  })

  it('compares what a lead costs with the other campaigns', () => {
    // Per lead: 500, 1000, 2000. Usual = 1000.
    expect(verdict([withLeads(20), withLeads(10), withLeads(5)])).toEqual([
      ['scale', 'leadsCheap'],
      ['keep', 'leadsUsual'],
      ['watch', 'leadsDear'],
    ])
  })

  it('says stop only after spending twice a lead with none to show', () => {
    const list = [withLeads(10), withLeads(10), campaign({ spend: 2_500 }), campaign({ spend: 500 }), campaign({ objective: 'OUTCOME_TRAFFIC' })]
    const out = rateCampaigns(list)
    expect(out[2].rated).toEqual({ rating: 'stop', reason: 'noLeadsSpent', values: { spend: 2500, usual: 1000 } })
    expect(out[3].rated.reason).toBe('noLeadsYet')
    // A campaign bought for visits is judged on its clicks.
    expect(out[4].rated.reason).toMatch(/^clicks/)
  })

  it('does not judge what hardly anyone saw, and does not compare across currencies', () => {
    expect(verdict([campaign({ impressions: 300 }), withLeads(10), { ...withLeads(2), currency: 'USD' }])).toEqual([
      ['unknown', 'fewViews'],
      ['keep', 'leadsOnly'],
      ['keep', 'leadsOnly'],
    ])
  })

  it('falls back to clicks when nothing brought a lead', () => {
    expect(verdict([campaign({ clicks: 0 })])).toEqual([['stop', 'noClicks']])
    expect(verdict([campaign({ clicks: 10 })])).toEqual([['watch', 'clickRateLow']])
    expect(verdict([campaign({ clicks: 400 }), campaign({ clicks: 100 }), campaign({ clicks: 40 })])).toEqual([
      ['keep', 'clicksCheap'],
      ['keep', 'clicksUsual'],
      ['watch', 'clicksDear'],
    ])
  })
})
