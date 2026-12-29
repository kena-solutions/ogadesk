import { describe, expect, it } from 'vitest'

import { apiSnippets, exampleBody } from './api-snippets'

describe('apiSnippets', () => {
  it('an SMS template: channel, id and its own parameters', () => {
    const s = apiSnippets({ origin: 'https://app.test/', channel: 'sms', templateId: 'abc', params: ['order_id', 'shop_name'] })
    expect(s.endpoint).toBe('https://app.test/api/v1/messages')
    expect(JSON.parse(s.body)).toEqual({ channel: 'sms', from: 'YourBrand', to: '+2348012345678', template: { id: 'abc', params: { order_id: 'A1042', shop_name: 'your shop name' } } })
    expect(s.curl).toContain('https://app.test/api/v1/messages')
    expect(s.curl).toContain('Authorization: Bearer YOUR_API_KEY')
    expect(s.javascript).toContain("'Idempotency-Key'")
    expect(s.python).toContain('requests.post')
  })
  it('a template without parameters has no params', () => {
    expect(exampleBody({ origin: 'x', channel: 'email', templateId: 'e1', params: [] })).toEqual({ channel: 'email', from: 'hello@yourdomain.com', to: 'amina@example.com', template: { id: 'e1' } })
  })
  it('uses the first sender as from, in every snippet', () => {
    const s = apiSnippets({ origin: 'https://app.test', channel: 'email', templateId: 'e1', params: [], from: 'orders@shop.com' })
    for (const code of [s.curl, s.javascript, s.python]) expect(code).toContain('orders@shop.com')
  })
  it('adds contact_id only when the template reads contact details', () => {
    const base = { origin: 'https://app.test', channel: 'email' as const, templateId: 'e1', params: [] }
    expect(exampleBody(base)).not.toHaveProperty('contact_id')
    expect(exampleBody({ ...base, needsContact: true })).toMatchObject({ contact_id: '<contact id>' })
    expect(apiSnippets({ ...base, needsContact: true }).curl).toContain('contact_id')
  })
  it('a WhatsApp utility template uses the template call', () => {
    expect(exampleBody({ origin: 'x', channel: 'whatsapp', templateName: 'order_update', language: 'en_US', params: [], positional: 2 })).toEqual({
      to: '+2348012345678', type: 'template', template: { name: 'order_update', language: 'en_US', params: ['value 1', 'value 2'] },
    })
  })
})
