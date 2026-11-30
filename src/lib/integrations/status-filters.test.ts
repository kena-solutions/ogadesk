import { describe, expect, it } from 'vitest'

import { currentStatus, statusFilter, withStatus } from './status-filters'
import type { FilterGroup } from '@/lib/segments/types'

const empty: FilterGroup = { version: 1, op: 'and', rules: [] }

describe('status quick filters', () => {
  it('sets, reads and clears one rule without touching the others', () => {
    const tagged: FilterGroup = { ...empty, rules: [{ field: 'tags', operator: 'has_any', value: ['t1'] }] }
    const on = withStatus(tagged, 'f1', 'Accepted')
    expect(on.rules).toEqual([{ field: 'tags', operator: 'has_any', value: ['t1'] }, { field: 'cf:f1', operator: 'is', value: 'Accepted' }])
    expect(currentStatus(on, 'f1')).toBe('Accepted')
    expect(currentStatus(on, 'other')).toBeNull()
    const swapped = withStatus(on, 'f1', 'Declined')
    expect(swapped.rules).toHaveLength(2)
    expect(currentStatus(swapped, 'f1')).toBe('Declined')
    expect(withStatus(swapped, 'f1', null).rules).toEqual([{ field: 'tags', operator: 'has_any', value: ['t1'] }])
  })
  it('offers the statuses the integrations really write', () => {
    expect(statusFilter('appointment').values).toEqual(expect.arrayContaining(['Pending', 'Accepted', 'Declined', 'Cancelled', 'Completed']))
    expect(statusFilter('payment').values).toEqual(['Pending', 'Paid', 'Failed', 'Abandoned'])
  })
})
