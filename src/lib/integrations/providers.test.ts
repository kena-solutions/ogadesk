import { describe, expect, it } from 'vitest'

import { PROVIDERS, buildArguments, inboxAction } from './providers'

describe('inbox actions', () => {
  it('maps form values to tool arguments, dropping empty optionals and parsing numbers', () => {
    const a = inboxAction('paystack', 'payment_link')!
    expect(buildArguments(a, { amount: '15000', description: ' Consultation ' })).toEqual({ args: { amount: 15000, description: 'Consultation' }, missing: null })
    const b = inboxAction('google_calendar', 'book_now')!
    expect(buildArguments(b, { title: 'Hi', start: '2026-12-01T10:00', notes: '' }).args).toEqual({ title: 'Hi', start: '2026-12-01T10:00' })
  })
  it('parses durations, keeps true booleans and drops false ones', () => {
    const b = inboxAction('google_calendar', 'book_now')!
    expect(buildArguments(b, { title: 'Hi', start: '2026-12-01T10:00', duration_minutes: '60', create_meet: 'true' }).args).toEqual({ title: 'Hi', start: '2026-12-01T10:00', duration_minutes: 60, create_meet: true })
    expect(buildArguments(b, { title: 'Hi', start: '2026-12-01T10:00', create_meet: 'false' }).args).toEqual({ title: 'Hi', start: '2026-12-01T10:00' })
  })
  it('reports the first missing required field', () => {
    expect(buildArguments(inboxAction('paystack', 'payment_link')!, { amount: '5' }).missing).toBe('description')
  })
  it('every action points at a tool the provider really has', async () => {
    const { PAYSTACK_TOOLS } = await import('@/lib/ai/tools/executors/paystack')
    const { CALENDAR_TOOLS } = await import('@/lib/ai/tools/executors/google-calendar')
    const tools = { paystack: PAYSTACK_TOOLS.map((t) => t.name), google_calendar: CALENDAR_TOOLS.map((t) => t.name) }
    for (const p of PROVIDERS) for (const a of p.inboxActions) expect(tools[p.kind]).toContain(a.tool)
  })
})
