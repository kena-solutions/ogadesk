import { describe, expect, it } from 'vitest'

import type { ScheduleRow } from '@/lib/broadcasts/scheduler'
import type { CampaignSummary } from '@/lib/campaigns/queries'
import type { Broadcast } from '@/types'

import { columnPrefsKey, dateWindow, distinct, filterCount, filterRows, filtersFromQuery, fromBroadcast, fromCampaign, fromSchedule, hasFilters, mergeRows, NO_FILTERS, paginate, parseColumnPrefs } from './rows'

const wa = (o: Partial<Broadcast> = {}) => ({ id: 'w1', name: 'Promo', template_name: 'welcome', status: 'sent', total_recipients: 10, delivered_count: 8, read_count: 4, created_at: '2026-12-10T10:00:00Z', ...o }) as Broadcast
const camp = (o: Partial<CampaignSummary> = {}) => ({ id: 'c1', name: 'News', subject: 'Hi', status: 'sent', total_recipients: 5, created_at: '2026-12-12T10:00:00Z', started_at: null, finished_at: null, scheduled_at: null, template_name: 'monthly', delivered: 4, opened: 2, ...o }) as CampaignSummary
const rep = (o: Partial<ScheduleRow> = {}) => ({ id: 'r1', name: 'Weekly', template_name: 'tips', status: 'active', next_run_at: '2026-12-20T08:00:00Z', last_run_at: null, ...o }) as ScheduleRow

describe('mapping', () => {
  it('WhatsApp: scheduled is "later" and dated by its send time, the rest are "now"', () => {
    expect(fromBroadcast(wa())).toMatchObject({ channel: 'whatsapp', type: 'now', date: '2026-12-10T10:00:00Z', href: '/broadcasts/w1', read: 4 })
    expect(fromBroadcast(wa({ status: 'scheduled', scheduled_at: '2026-12-30T09:00:00Z' }))).toMatchObject({ type: 'later', date: '2026-12-30T09:00:00Z' })
  })
  it('campaigns: email can say who opened, SMS cannot', () => {
    expect(fromCampaign(camp(), 'email')).toMatchObject({ channel: 'email', template: 'monthly', delivered: 4, read: 2, href: '/broadcasts/email/c1' })
    expect(fromCampaign(camp(), 'sms')).toMatchObject({ channel: 'sms', read: null, href: '/broadcasts/sms/c1' })
    expect(fromCampaign(camp({ status: 'scheduled', scheduled_at: '2027-01-02T00:00:00Z' }), 'sms')).toMatchObject({ type: 'later', date: '2027-01-02T00:00:00Z' })
    expect(fromCampaign(camp({ template_name: undefined }), 'sms').template).toBe('')
    expect(fromCampaign(camp({ has_links: true, clicked: 3 }), 'sms')).toMatchObject({ read: 3, readIsClick: true })
  })
  it('repeating rules: dated by the next run, ended when nothing is left to run', () => {
    expect(fromSchedule(rep())).toMatchObject({ type: 'repeating', status: 'active', date: '2026-12-20T08:00:00Z', href: null })
    expect(fromSchedule(rep({ next_run_at: null }))).toMatchObject({ status: 'ended' })
    expect(fromSchedule(rep({ status: 'paused' })).status).toBe('paused')
  })
  it('merges newest first', () => {
    const rows = mergeRows([fromBroadcast(wa())], [fromCampaign(camp(), 'email')], [fromSchedule(rep())])
    expect(rows.map((r) => r.key)).toEqual(['r:r1', 'c:c1', 'b:w1'])
  })
})

describe('filters', () => {
  const rows = mergeRows([fromBroadcast(wa()), fromBroadcast(wa({ id: 'w2', name: 'Sale', status: 'scheduled', scheduled_at: '2026-12-30T09:00:00Z' }))], [fromCampaign(camp(), 'email'), fromCampaign(camp({ id: 'c2', name: 'Text', template_name: 'promo' }), 'sms')], [fromSchedule(rep())])
  const f = (o: Partial<typeof NO_FILTERS>) => ({ ...NO_FILTERS, ...o })
  it('searches the name and the template', () => {
    expect(filterRows(rows, f({ search: 'sale' })).map((r) => r.id)).toEqual(['w2'])
    expect(filterRows(rows, f({ search: 'TIPS' })).map((r) => r.id)).toEqual(['r1'])
  })
  it('filters by channel, type, status and template, and combines them', () => {
    expect(filterRows(rows, f({ channels: ['sms'] })).map((r) => r.id)).toEqual(['c2'])
    expect(filterRows(rows, f({ types: ['later'] })).map((r) => r.id)).toEqual(['w2'])
    expect(filterRows(rows, f({ types: ['repeating'] })).map((r) => r.id)).toEqual(['r1'])
    expect(filterRows(rows, f({ statuses: ['sent'] })).length).toBe(3)
    expect(filterRows(rows, f({ templates: ['welcome'] })).map((r) => r.id)).toEqual(['w2', 'w1'])
    expect(filterRows(rows, f({ channels: ['whatsapp'], types: ['now'] })).map((r) => r.id)).toEqual(['w1'])
  })
  it('filters by date', () => {
    const now = new Date('2026-12-13T12:00:00')
    expect(filterRows(rows, f({ date: '7d' }), now).map((r) => r.id).sort()).toEqual(['c1', 'c2', 'w1'])
    expect(filterRows(rows, f({ date: 'today' }), now)).toEqual([])
    expect(filterRows(rows, f({ date: 'custom', from: '2026-12-20', to: '2026-12-31' }), now).map((r) => r.id).sort()).toEqual(['r1', 'w2'])
    expect(filterRows(rows, f({ date: 'custom', from: '', to: '' }), now).length).toBe(5)
  })
  it('knows when a filter is in use, and how many', () => {
    expect(hasFilters(NO_FILTERS)).toBe(false)
    expect(hasFilters(f({ search: ' x ' }))).toBe(true)
    expect(filterCount(f({ search: 'x', channels: ['sms'], date: '7d' }))).toBe(2)
  })
  it('turns the old tab and channel links into starting filters', () => {
    expect(filtersFromQuery(new URLSearchParams('tab=repeating'))).toMatchObject({ types: ['repeating'], channels: [] })
    expect(filtersFromQuery(new URLSearchParams('tab=scheduled&channel=sms'))).toMatchObject({ types: ['later'], channels: ['sms'] })
    expect(filtersFromQuery(new URLSearchParams('channel=nope'))).toEqual(NO_FILTERS)
  })
  it('lists distinct templates, sorted, without blanks', () => {
    expect(distinct(rows, (r) => r.template)).toEqual(['monthly', 'promo', 'tips', 'welcome'])
  })
})

describe('dateWindow', () => {
  it('is null for any time and an empty custom range', () => {
    expect(dateWindow({ date: 'any', from: '', to: '' })).toBeNull()
    expect(dateWindow({ date: 'custom', from: 'x', to: '' })).toBeNull()
  })
  it('keeps an open end open', () => {
    expect(dateWindow({ date: 'custom', from: '2026-12-01', to: '' })!.to).toBe(Infinity)
  })
})

describe('paginate and column prefs', () => {
  it('clamps the page', () => {
    expect(paginate([1, 2, 3, 4, 5], 1, 2)).toEqual({ rows: [3, 4], pages: 3, page: 1 })
    expect(paginate([1, 2, 3], 9, 2).page).toBe(1)
    expect(paginate([], 0, 25)).toEqual({ rows: [], pages: 1, page: 0 })
  })
  it('shows every column unless saved data hides some, and survives bad data', () => {
    expect(parseColumnPrefs(null)).toEqual([])
    expect(parseColumnPrefs('{not json')).toEqual([])
    expect(parseColumnPrefs(JSON.stringify({ hidden: ['read', 'bogus', 5] }))).toEqual(['read'])
    expect(columnPrefsKey('a1')).toBe('ogadesk:broadcast-columns:a1')
  })
})
