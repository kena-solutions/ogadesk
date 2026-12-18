import { describe, expect, it } from 'vitest'

import { whyNotQualified } from './scoring'
import type { FormField } from './types'

const fields = [{ id: 'a', kind: 'custom_field', label: 'Budget', disqualify: ['Under 100'] }] as FormField[]

describe('whyNotQualified', () => {
  it('reports points short and the disqualifying answer', () => {
    const r = whyNotQualified(fields, { a: { label: 'Budget', value: 'under 100' } }, 5, 22)
    expect(r).toEqual({ score: 5, needed: 22, disqualifying: [['Budget', 'under 100']] })
  })
  it('has no disqualifying answers when none match', () => {
    expect(whyNotQualified(fields, { a: { label: 'Budget', value: 'Over 500' } }, 5, 22).disqualifying).toEqual([])
  })
})
