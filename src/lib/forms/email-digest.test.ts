import { describe, expect, it } from 'vitest'
import { renderEmail } from '@/lib/email/render'
import { digestDue } from './email-digest'

describe('email digest', () => {
  it('is due on every Nth lead only', () => {
    expect(digestDue(9, 10)).toBe(false)
    expect(digestDue(10, 10)).toBe(true)
    expect(digestDue(11, 10)).toBe(false)
    expect(digestDue(20, 10)).toBe(true)
    expect(digestDue(0, 10)).toBe(false)
    expect(digestDue(1, 1)).toBe(true)
  })
  it('uses the shared email design and escapes what visitors typed', async () => {
    const m = await renderEmail('lead_digest', 'en', { name: 'Ada', form: 'Contact', link: 'IG bio', count: 10, leads: ['<b>Ada</b> · +2348031234567'], path: '/forms/f1' })
    expect(m.subject).toContain('IG bio')
    expect(m.html).toContain('data-ogadesk-email')
    expect(m.html).not.toContain('<b>Ada</b>')
    expect(m.html).toContain('&lt;b&gt;Ada')
    expect(m.html).toContain('/forms/f1')
    expect(m.text).toContain('+2348031234567')
  })
  it('names the plain link when there is no tracking', async () => {
    const m = await renderEmail('lead_digest', 'en', { name: '', form: 'Contact', link: '', count: 10, leads: [], path: '/forms/f1' })
    expect(m.subject).toContain('the plain link')
  })
})
