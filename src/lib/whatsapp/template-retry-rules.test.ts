import { describe, expect, it } from 'vitest'
import { canRetryTemplate } from './template-retry-rules'

describe('canRetryTemplate', () => {
  it('retries a draft that never reached WhatsApp', () => {
    expect(canRetryTemplate({ status: 'DRAFT', meta_template_id: null, category: 'Utility' })).toBe(true)
    expect(canRetryTemplate({ status: undefined, meta_template_id: null, category: 'Utility' })).toBe(true)
  })
  it('replaces a rejected authentication template', () => {
    expect(canRetryTemplate({ status: 'REJECTED', meta_template_id: 'm1', category: 'Authentication' })).toBe(true)
  })
  it('leaves anything else to the edit flow', () => {
    expect(canRetryTemplate({ status: 'REJECTED', meta_template_id: 'm1', category: 'Utility' })).toBe(false)
    expect(canRetryTemplate({ status: 'APPROVED', meta_template_id: 'm1', category: 'Utility' })).toBe(false)
    expect(canRetryTemplate({ status: 'PENDING', meta_template_id: 'm1', category: 'Utility' })).toBe(false)
    expect(canRetryTemplate({ status: 'DRAFT', meta_template_id: 'm1', category: 'Utility' })).toBe(false)
  })
})
