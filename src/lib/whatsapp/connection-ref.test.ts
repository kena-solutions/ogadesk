import { describe, expect, it } from 'vitest'
import { resolveConnectionRef } from './connection-ref'

const A = '11111111-1111-4111-8111-111111111111'
const B = '22222222-2222-4222-8222-222222222222'

function dbWith(rows: { id: string; display_phone_number: string | null }[], error: unknown = null) {
  const q: Record<string, unknown> = {}
  q.select = () => q
  q.eq = () => q
  q.order = async () => ({ data: rows, error })
  return { from: () => q } as never
}

const rows = [
  { id: A, display_phone_number: '+234 812 721 6323' },
  { id: B, display_phone_number: '+1 555-624-9792' },
]

describe('resolveConnectionRef', () => {
  it('returns null when neither is given, without touching the database', async () => {
    const db = { from: () => { throw new Error('should not query') } } as never
    expect(await resolveConnectionRef(db, 'acct', {})).toEqual({ ok: true, id: null })
  })

  it('finds the number by its phone, ignoring spaces and dashes', async () => {
    expect(await resolveConnectionRef(dbWith(rows), 'acct', { from: '+2348127216323' })).toEqual({ ok: true, id: A })
    expect(await resolveConnectionRef(dbWith(rows), 'acct', { from: '+1 (555) 624-9792' })).toEqual({ ok: true, id: B })
  })

  it('still accepts the connection id', async () => {
    expect(await resolveConnectionRef(dbWith(rows), 'acct', { id: B })).toEqual({ ok: true, id: B })
  })

  it('accepts both when they agree', async () => {
    expect(await resolveConnectionRef(dbWith(rows), 'acct', { id: A, from: '+2348127216323' })).toEqual({ ok: true, id: A })
  })

  it('rejects when they point to different numbers', async () => {
    const r = await resolveConnectionRef(dbWith(rows), 'acct', { id: B, from: '+2348127216323' })
    expect(r).toMatchObject({ ok: false, code: 'bad_request' })
  })

  it('lists your numbers when `from` is not one of them', async () => {
    const r = await resolveConnectionRef(dbWith(rows), 'acct', { from: '+14155550123' })
    expect(r).toMatchObject({ ok: false })
    expect((r as { message: string }).message).toContain('+234 812 721 6323')
  })

  it('rejects a malformed `from` or id', async () => {
    expect(await resolveConnectionRef(dbWith(rows), 'acct', { from: '08127216323' })).toMatchObject({ ok: false })
    expect(await resolveConnectionRef(dbWith(rows), 'acct', { from: 123 })).toMatchObject({ ok: false })
    expect(await resolveConnectionRef(dbWith(rows), 'acct', { id: 'nope' })).toMatchObject({ ok: false })
  })

  it('rejects an id from another workspace', async () => {
    const r = await resolveConnectionRef(dbWith(rows), 'acct', { id: '33333333-3333-4333-8333-333333333333' })
    expect(r).toMatchObject({ ok: false })
  })
})
