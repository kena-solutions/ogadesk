import type { SupabaseClient } from '@supabase/supabase-js'
import { describe, expect, it, vi } from 'vitest'

import { duplicateSmsTemplate, MAX_SMS_TEMPLATES, saveSmsTemplate, SmsTemplateError } from './sms-templates'

const ACC = 'acc-1'
const row = { id: 'id-1', name: 'Hello', body: 'Hi there', status: 'ready', issues: [], review_note: null, updated_at: '2026-01-01T00:00:00Z' }

/** Records writes; reads answer from `data`. */
function fakeDb(data: { count?: number; found?: unknown; names?: string[]; error?: { code: string } } = {}) {
  const writes: { op: string; arg: Record<string, unknown>; filters: [string, unknown][] }[] = []
  const db = {
    from: () => {
      const filters: [string, unknown][] = []
      let write: string | null = null
      const q: Record<string, unknown> = {
        select: () => q,
        eq: (k: string, v: unknown) => (filters.push([k, v]), q),
        like: () => q,
        order: () => q,
        insert: (arg: Record<string, unknown>) => (writes.push({ op: 'insert', arg, filters }), (write = 'insert'), q),
        update: (arg: Record<string, unknown>) => (writes.push({ op: 'update', arg, filters }), (write = 'update'), q),
        maybeSingle: async () => (data.error && write ? { data: null, error: data.error } : { data: write ? { ...row, ...writes.at(-1)!.arg } : (data.found ?? null), error: null }),
        then: (resolve: (v: unknown) => void) => resolve({ data: (data.names ?? []).map((name) => ({ name })), count: data.count ?? 0, error: null }),
      }
      return q
    },
  }
  return { db: db as unknown as SupabaseClient, writes }
}
const ready = vi.fn(async () => ({ verdict: 'ready' as const, issues: [] }))

describe('saveSmsTemplate', () => {
  it('checks the text as an SMS, stores the verdict and drops any earlier approval', async () => {
    const { db, writes } = fakeDb()
    const check = vi.fn(async () => ({ verdict: 'review' as const, issues: ['looks odd'] }))
    const out = await saveSmsTemplate(db, ACC, 'id-1', { name: '  Order  ', body: 'Your order\r\nis here' }, check)
    expect(check).toHaveBeenCalledWith(db, ACC, '', 'Your order\nis here', undefined, 'sms')
    expect(writes[0]!.arg).toMatchObject({ name: 'Order', status: 'review', issues: ['looks odd'], review_note: null, reviewed_by: null })
    expect(writes[0]!.filters).toContainEqual(['account_id', ACC])
    expect(out.status).toBe('review')
  })
  it('refuses an empty name or text and anything over ten parts', async () => {
    const { db } = fakeDb()
    await expect(saveSmsTemplate(db, ACC, null, { name: '', body: 'x' }, ready)).rejects.toMatchObject({ code: 'invalid' })
    await expect(saveSmsTemplate(db, ACC, null, { name: 'n', body: ' ' }, ready)).rejects.toMatchObject({ code: 'invalid' })
    await expect(saveSmsTemplate(db, ACC, null, { name: 'n', body: 'a'.repeat(1531) }, ready)).rejects.toMatchObject({ code: 'invalid' })
    await expect(saveSmsTemplate(db, ACC, null, { name: 'n', body: '😀'.repeat(400) }, ready)).rejects.toMatchObject({ code: 'invalid' })
    expect(ready).not.toHaveBeenCalled()
  })
  it('saves a sender change on its own, without checking the text again', async () => {
    const check = vi.fn(ready)
    const { db, writes } = fakeDb({ found: row })
    const sender = '3f1c9a52-8b1e-4d6e-9a41-2b7e5c0d1f22'
    await saveSmsTemplate(db, ACC, 'id-1', { name: 'Hello', body: 'Hi there', senderId: sender }, check)
    expect(check).not.toHaveBeenCalled()
    expect(writes).toHaveLength(1)
    expect(writes[0]!.arg).toEqual({ sender_id: sender })
    await saveSmsTemplate(db, ACC, 'id-1', { name: 'Hello', body: 'New text', senderId: sender }, check)
    expect(check).toHaveBeenCalledOnce()
    await expect(saveSmsTemplate(db, ACC, 'id-1', { name: 'Hello', body: 'x', senderId: 'ACME' }, check)).rejects.toMatchObject({ code: 'invalid' })
  })
  it('stops at the template limit and reports a taken name', async () => {
    await expect(saveSmsTemplate(fakeDb({ count: MAX_SMS_TEMPLATES }).db, ACC, null, { name: 'n', body: 'x' }, ready)).rejects.toMatchObject({ code: 'limit', status: 409 })
    await expect(saveSmsTemplate(fakeDb({ error: { code: '23505' } }).db, ACC, null, { name: 'n', body: 'x' }, ready)).rejects.toBeInstanceOf(SmsTemplateError)
  })
  it('says not found when the template to change is not this business\u2019s', async () => {
    const { db } = fakeDb()
    const miss = { ...db, from: () => ({ update: () => ({ eq: () => ({ eq: () => ({ select: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }) }) }) } as unknown as SupabaseClient
    await expect(saveSmsTemplate(miss, ACC, 'other', { name: 'n', body: 'x' }, ready)).rejects.toMatchObject({ code: 'not_found', status: 404 })
  })
})

describe('duplicateSmsTemplate', () => {
  it('copies under a free name and checks the copy like any save', async () => {
    const { db, writes } = fakeDb({ found: row, names: ['Hello', 'Hello copy'] })
    await duplicateSmsTemplate(db, ACC, 'id-1')
    expect(writes.at(-1)!.arg).toMatchObject({ name: 'Hello copy 2', body: 'Hi there', account_id: ACC })
  })
})
