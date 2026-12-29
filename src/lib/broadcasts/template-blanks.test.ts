import { describe, expect, it } from 'vitest'

import type { Contact } from '@/types'

import type { ResolveData } from './params'
import { blankValue } from './template-blanks'

const contact = { id: 'c1', name: 'Mia Okafor', phone: '+2348000000000', email: '' } as Contact
const data: ResolveData = {
  now: new Date('2026-12-29T09:00:00Z'),
  timeZone: 'UTC',
  language: 'en_US',
  run: 0,
  businessName: 'Kena',
  custom: new Map([['c1', new Map([['f1', '₦5,000']])]]),
  teammates: new Map(),
  tags: new Map(),
}

describe('blankValue', () => {
  it('takes typed text as it is, even before anything has loaded', () => {
    expect(blankValue({ type: 'static', value: ' Friday ' }, null, null)).toBe('Friday')
  })

  it("fills in the contact's details and custom fields", () => {
    expect(blankValue({ type: 'field', value: 'first_name' }, contact, data)).toBe('Mia')
    expect(blankValue({ type: 'custom_field', value: 'f1' }, contact, data)).toBe('₦5,000')
    expect(blankValue({ type: 'business', value: 'name' }, contact, data)).toBe('Kena')
  })

  it('is empty when the contact has nothing there, unless there is a fallback', () => {
    expect(blankValue({ type: 'field', value: 'email' }, contact, data)).toBe('')
    expect(blankValue({ type: 'field', value: 'email', fallback: 'none' }, contact, data)).toBe('none')
    expect(blankValue({ type: 'field', value: 'name' }, contact, null)).toBe('')
    expect(blankValue(undefined, contact, data)).toBe('')
  })
})
