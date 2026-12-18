import { describe, expect, it } from 'vitest'
import { buildDigestEmail, digestDue } from './email-digest'

describe('email digest', () => {
  it('is due on every Nth lead only', () => {
    expect(digestDue(9, 10)).toBe(false)
    expect(digestDue(10, 10)).toBe(true)
    expect(digestDue(11, 10)).toBe(false)
    expect(digestDue(20, 10)).toBe(true)
    expect(digestDue(0, 10)).toBe(false)
    expect(digestDue(1, 1)).toBe(true)
  })
  it('lists the leads and escapes what visitors typed', () => {
    const m = buildDigestEmail({ formId: 'f1', formName: 'Contact', linkLabel: 'IG bio', count: 10, leads: [{ name: '<b>Ada</b>', phone: '+2348031234567', at: '2026-12-18T10:00:00Z' }] })
    expect(m.subject).toContain('IG bio')
    expect(m.html).not.toContain('<b>Ada</b>')
    expect(m.html).toContain('&lt;b&gt;Ada')
    expect(m.text).toContain('+2348031234567')
  })
})
