import { describe, expect, it } from 'vitest'
import { renderEmail } from './render'

describe('domain_status email', () => {
  const vars = { name: 'Ada', domain: 'acme.com', target: 'domains.ogadesk.com', nameservers: 'a.ns, b.ns', current: 'old.ns' }

  it('renders every state and cause in every language without leftover placeholders', async () => {
    for (const locale of ['en', 'fr', 'es', 'pt', 'ko', 'ar', 'hi', 'id', 'sw']) {
      for (const state of ['live', 'waiting', 'failed'] as const) {
        for (const cause of ['txt', 'cname', 'nameservers', 'certificate', 'ours'] as const) {
          const e = await renderEmail('domain_status', locale, { ...vars, state, cause })
          expect(e.subject, locale).toContain('acme.com')
          expect(e.text, `${locale} ${state} ${cause}`).not.toMatch(/\{\w+\}|domainStatus\./)
          expect(e.html).toContain(state === 'live' ? '/forms' : '/settings?tab=domains')
        }
      }
    }
  })

  it('says which nameservers to set', async () => {
    const e = await renderEmail('domain_status', 'en', { ...vars, state: 'waiting', cause: 'nameservers' })
    expect(e.text).toContain('a.ns, b.ns')
    expect(e.text).toContain('old.ns')
  })
})
