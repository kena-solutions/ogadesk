import { describe, expect, it } from 'vitest'

import { apiSnippets, exampleBody } from './api-snippets'

describe('apiSnippets', () => {
  it('an SMS template: channel, id and its own parameters', () => {
    const s = apiSnippets({ origin: 'https://app.test/', channel: 'sms', templateId: 'abc', params: ['order_id', 'shop_name'] })
    expect(s.endpoint).toBe('https://app.test/api/v1/messages')
    expect(JSON.parse(s.body)).toEqual({ channel: 'sms', to: '+2348012345678', template: { id: 'abc', params: { order_id: 'A1042', shop_name: 'your shop name' } } })
    expect(s.curl).toContain('https://app.test/api/v1/messages')
    expect(s.curl).toContain('Authorization: Bearer YOUR_API_KEY')
    expect(s.javascript).toContain("'Idempotency-Key'")
    expect(s.python).toContain('requests.post')
  })
  it('a template without parameters has no params', () => {
    expect(exampleBody({ origin: 'x', channel: 'email', templateId: 'e1', params: [] })).toEqual({ channel: 'email', to: 'amina@example.com', template: { id: 'e1' } })
  })
  it('a WhatsApp utility template uses the template call', () => {
    expect(exampleBody({ origin: 'x', channel: 'whatsapp', templateName: 'order_update', language: 'en_US', params: [], positional: 2 })).toEqual({
      to: '+2348012345678', type: 'template', template: { name: 'order_update', language: 'en_US', params: ['value 1', 'value 2'] },
    })
  })
})
