import { describe, expect, it } from 'vitest'

import { dueToIso, parseScan, resolvePromises, todayInZone } from './promises'

describe('parseScan', () => {
  it('reads the object answer, fenced', () => {
    const out = parseScan('```json\n{"tags":[{"tag":"Pricing","confidence":0.9,"reason":"asked"}],"summary":" Wants a quote. ","promises":[{"what":"Pay deposit","due":"2026-12-21","confidence":0.8}]}\n```')
    expect(out.tags).toEqual([{ tag: 'Pricing', confidence: 0.9, reason: 'asked' }])
    expect(out.summary).toBe('Wants a quote.')
    expect(out.promises).toEqual([{ what: 'Pay deposit', due: '2026-12-21', confidence: 0.8 }])
  })
  it('still reads the older bare tag array', () => {
    expect(parseScan('[{"tag":"A","confidence":0.5}]').tags).toHaveLength(1)
  })
  it('gives an empty answer for garbage', () => {
    expect(parseScan('nothing')).toEqual({ tags: [], summary: '', promises: [] })
    expect(parseScan('{oops')).toEqual({ tags: [], summary: '', promises: [] })
  })
})

describe('dueToIso', () => {
  it('converts workspace time to UTC', () => {
    expect(dueToIso('2026-12-21T14:30', 'Africa/Lagos')).toBe('2026-12-21T13:30:00.000Z')
    expect(dueToIso('2026-12-21', 'UTC')).toBe('2026-12-21T09:00:00.000Z')
  })
  it('rejects impossible dates', () => {
    expect(dueToIso('2026-02-31', 'UTC')).toBeNull()
    expect(dueToIso('next friday', 'UTC')).toBeNull()
  })
})

describe('resolvePromises', () => {
  const now = new Date('2026-12-18T10:00:00Z')
  it('drops past and far-future promises', () => {
    const out = resolvePromises(
      [
        { what: 'past', due: '2026-12-01', confidence: 1 },
        { what: 'ok', due: '2026-12-21', confidence: 1 },
        { what: 'far', due: '2029-01-01', confidence: 1 },
      ],
      'UTC',
      now,
    )
    expect(out.map((p) => p.what)).toEqual(['ok'])
  })
})

describe('todayInZone', () => {
  it('uses the workspace zone', () => {
    expect(todayInZone('Pacific/Auckland', new Date('2026-12-18T20:00:00Z')).date).toBe('2026-12-19')
  })
})
