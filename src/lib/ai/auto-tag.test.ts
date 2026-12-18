import { describe, expect, it } from 'vitest'

import { decide, parseSuggestions, resolveSuggestions, type Resolved } from './auto-tag'

const tags = [
  { id: 't1', name: 'Pricing' },
  { id: 't2', name: 'Refund' },
  { id: 't3', name: 'VIP' },
]
const base = { tags, skipTagIds: new Set<string>(), skipNames: new Set<string>(), allowNew: false }

describe('parseSuggestions', () => {
  it('reads a JSON array, including inside code fences and prose', () => {
    const out = parseSuggestions('Sure!\n```json\n[{"tag":"Pricing","confidence":0.9,"reason":"Asked the price"}]\n```')
    expect(out).toEqual([{ tag: 'Pricing', confidence: 0.9, reason: 'Asked the price' }])
  })
  it('gives [] for anything unusable and clamps confidence', () => {
    expect(parseSuggestions('no tags fit')).toEqual([])
    expect(parseSuggestions('[not json]')).toEqual([])
    expect(parseSuggestions('[{"tag":"A","confidence":7},{"nope":1},"x"]')).toEqual([{ tag: 'A', confidence: 1, reason: '' }])
  })
})

describe('resolveSuggestions', () => {
  it('matches names case-insensitively, strongest first, and drops unknown names', () => {
    const out = resolveSuggestions(
      [{ tag: 'refund', confidence: 0.6, reason: '' }, { tag: 'PRICING', confidence: 0.9, reason: '' }, { tag: 'Made up', confidence: 0.99, reason: '' }],
      base,
    )
    expect(out.map((r) => r.tagId)).toEqual(['t1', 't2'])
  })
  it('skips tags the contact has or that were already suggested', () => {
    const out = resolveSuggestions([{ tag: 'Pricing', confidence: 1, reason: '' }, { tag: 'VIP', confidence: 1, reason: '' }], { ...base, skipTagIds: new Set(['t1']) })
    expect(out.map((r) => r.tagId)).toEqual(['t3'])
  })
  it('honours an agent allow-list', () => {
    const out = resolveSuggestions([{ tag: 'Pricing', confidence: 1, reason: '' }, { tag: 'VIP', confidence: 1, reason: '' }], { ...base, allowedTagIds: ['t3'] })
    expect(out.map((r) => r.tagId)).toEqual(['t3'])
  })
  it('only proposes a new tag when allowed, never twice, and never over the allow-list', () => {
    const raw = [{ tag: 'Wholesale', confidence: 0.9, reason: '' }]
    expect(resolveSuggestions(raw, base)).toEqual([])
    expect(resolveSuggestions(raw, { ...base, allowNew: true })).toEqual([{ tagId: null, newName: 'AI: Wholesale', confidence: 0.9, reason: '' }])
    expect(resolveSuggestions(raw, { ...base, allowNew: true, skipNames: new Set(['wholesale']) })).toEqual([])
    expect(resolveSuggestions(raw, { ...base, allowNew: true, allowedTagIds: ['t1'] })).toEqual([])
  })
  it('returns at most three, and only one new one', () => {
    const many = ['Pricing', 'Refund', 'VIP', 'd'].map((n) => ({ tag: n, confidence: 0.9, reason: '' }))
    expect(resolveSuggestions(many, base)).toHaveLength(3)
    const news = ['a', 'b'].map((n) => ({ tag: n, confidence: 0.9, reason: '' }))
    expect(resolveSuggestions(news, { ...base, allowNew: true })).toHaveLength(1)
  })
  it('reuses an AI tag made earlier instead of proposing it again', () => {
    const out = resolveSuggestions([{ tag: 'Delivery', confidence: 0.9, reason: '' }], { ...base, allowNew: true, tags: [{ id: 'a1', name: 'AI: Delivery' }] })
    expect(out.map((r) => r.tagId)).toEqual(['a1'])
  })
})

describe('decide', () => {
  const items: Resolved[] = [
    { tagId: 't1', newName: null, confidence: 0.95, reason: '' },
    { tagId: 't2', newName: null, confidence: 0.5, reason: '' },
    { tagId: null, newName: 'New', confidence: 0.99, reason: '' },
  ]
  it('off does nothing', () => expect(decide('off', 0.8, items)).toEqual({ apply: [], suggest: [] }))
  it('suggest only suggests', () => {
    const d = decide('suggest', 0.8, items)
    expect(d.apply).toEqual([])
    expect(d.suggest).toHaveLength(3)
  })
  it('auto applies the sure ones, new tags included, and drops the unsure ones', () => {
    const d = decide('auto', 0.8, items)
    expect(d.apply.map((r) => r.tagId)).toEqual(['t1', null])
    expect(d.suggest).toEqual([])
  })
  it('auto offers the best one when nothing is sure', () => {
    const d = decide('auto', 0.99, items.slice(0, 2))
    expect(d.apply).toEqual([])
    expect(d.suggest.map((r) => r.tagId)).toEqual(['t1'])
  })
  it('hybrid applies the sure ones and suggests the rest', () => {
    const d = decide('hybrid', 0.8, items)
    expect(d.apply.map((r) => r.tagId)).toEqual(['t1', null])
    expect(d.suggest.map((r) => r.tagId)).toEqual(['t2'])
  })
})
