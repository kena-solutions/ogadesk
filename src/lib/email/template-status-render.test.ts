import { describe, expect, it } from 'vitest'
import { renderEmail } from './render'

describe('template_status email', () => {
  it('names the template, number and reason', async () => {
    const e = await renderEmail('template_status', 'en', { name: 'Ada', template: 'otp_verification', status: 'rejected', number: 'Sales line', reason: 'INVALID_FORMAT' })
    expect(e.subject).toContain('otp_verification')
    expect(e.text).toContain('Sales line')
    expect(e.text).toContain('INVALID_FORMAT')
    expect(e.html).toContain('/message-templates')
  })
  it('renders every outcome in every language without leftover placeholders', async () => {
    for (const locale of ['en', 'fr', 'es', 'pt', 'ko', 'ar', 'hi', 'id', 'sw']) {
      for (const status of ['approved', 'rejected', 'paused', 'disabled', 'submit_failed', 'submitted'] as const) {
        const e = await renderEmail('template_status', locale, { name: 'Ada', template: 'welcome', status })
        expect(e.subject, `${locale}/${status}`).toContain('welcome')
        expect(e.text).not.toMatch(/\{\w+\}/)
      }
    }
  })
})
