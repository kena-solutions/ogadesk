import { describe, expect, it } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

import { fillInteractive, fillMessageText } from './message-text'

const contact = { id: 'c1', name: 'Ada Obi', email: 'ada@example.com', phone: '+2348000000000', company: 'Acme' }

/** Only the reads a fill makes. */
const db = (asked: string[] = []) =>
  ({
    from: (table: string) => {
      asked.push(table)
      const rows = table === 'contacts' ? contact : table === 'accounts' ? { name: 'Kena', timezone: 'UTC' } : []
      const query: Record<string, unknown> = {}
      for (const m of ['select', 'eq', 'in', 'order', 'range', 'not']) query[m] = () => query
      query.maybeSingle = async () => ({ data: rows, error: null })
      query.then = (done: (v: unknown) => unknown) => done({ data: rows, error: null })
      return query
    },
  }) as unknown as SupabaseClient

const fill = (text: string, asked?: string[]) =>
  fillMessageText(db(asked), { accountId: 'a', contactId: 'c1', text, context: { message_text: 'hello {{name}}', vars: { plan: 'Gold' } } })

describe('fillMessageText', () => {
  it('fills contact and business tags, with fallbacks', async () => {
    expect(await fill('Hi {{first_name | default: "there"}} of {{company}}, {{ name }} from {{business_name}}')).toBe('Hi Ada of Acme, Ada Obi from Kena')
  })

  it('fills the body, header and footer of buttons, within their limits, and leaves labels', async () => {
    const payload = { kind: 'buttons' as const, body: 'Hi {{first_name}}', header: `${'x'.repeat(58)}{{name}}`, buttons: [{ id: 'b', title: '{{name}}' }] }
    const out = await fillInteractive(db(), { accountId: 'a', contactId: 'c1', payload, context: {} })
    expect(out).toEqual({ ...payload, body: 'Hi Ada', header: `${'x'.repeat(58)}Ad` })
  })

  it('fills what the run carries without filling tags inside it, and reads no contact for that', async () => {
    const asked: string[] = []
    expect(await fill('"{{message.text}}" {{vars.plan}}{{vars.none}}{{nope}}', asked)).toBe('"hello {{name}}" Gold')
    expect(asked).toEqual([])
  })
})
