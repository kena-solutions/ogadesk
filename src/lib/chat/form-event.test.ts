import { describe, expect, it, vi } from 'vitest'

import { sendFormEvent } from './form-event'

describe('sendFormEvent', () => {
  it('posts the event to the form event endpoint', () => {
    const f = vi.fn(async () => new Response('{}'))
    sendFormEvent('abc123def456', 'view', 'vis-12345678', f as never)
    expect(f).toHaveBeenCalledWith('/api/public/forms/abc123def456/event', expect.objectContaining({ method: 'POST', body: JSON.stringify({ type: 'view', visitorId: 'vis-12345678' }) }))
  })
  it('does nothing without a usable visitor id, and never throws', () => {
    const f = vi.fn(() => { throw new Error('offline') })
    sendFormEvent('abc123def456', 'start', 'short', f as never)
    expect(f).not.toHaveBeenCalled()
    expect(() => sendFormEvent('abc123def456', 'start', 'vis-12345678', f as never)).not.toThrow()
  })
})
