import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/email/queue', () => ({ queueChatUnseenEmail: vi.fn(async () => true) }))
vi.mock('@/lib/templates/email-test', () => ({ deliverTemplateEmail: vi.fn(async () => ({ sentTo: 'x' })) }))

import { CAP_MIN, GAPS_MIN, MAX_ALERTS, decide, gapMs, noteUnseen, previewOf, resetStreak } from './offline-alerts'

type Row = { conversation_id: string; audience: string; account_id: string; streak: number; pending: number; preview: string | null; next_alert_at: string }

/** A one-table stand-in for chat_offline_alerts that understands the calls the module makes. */
function fakeDb() {
  const rows: Row[] = []
  const db = {
    from: () => {
      const filters: [string, unknown][] = []
      let op: 'select' | 'update' | 'upsert' | 'delete' = 'select'
      let patch: Partial<Row> = {}
      let incoming: Row | null = null
      const match = () => rows.filter((r) => filters.every(([k, v]) => (r as unknown as Record<string, unknown>)[k] === v))
      const b: Record<string, unknown> = {}
      b.select = () => b
      b.eq = (k: string, v: unknown) => (filters.push([k, v]), b)
      b.update = (p: Partial<Row>) => ((op = 'update'), (patch = p), b)
      b.delete = () => ((op = 'delete'), b)
      b.upsert = (r: Row) => ((op = 'upsert'), (incoming = r), b)
      b.maybeSingle = async () => ({ data: match()[0] ? { ...match()[0] } : null })
      b.then = (resolve: (v: unknown) => unknown) => {
        if (op === 'upsert') {
          const exists = rows.some((r) => r.conversation_id === incoming!.conversation_id && r.audience === incoming!.audience)
          if (!exists) rows.push(incoming!)
          return resolve({ data: exists ? [] : [{ conversation_id: incoming!.conversation_id }] })
        }
        if (op === 'update') {
          const hit = match()
          hit.forEach((r) => Object.assign(r, patch))
          return resolve({ data: hit.map((r) => ({ conversation_id: r.conversation_id })) })
        }
        if (op === 'delete') {
          match().forEach((r) => rows.splice(rows.indexOf(r), 1))
          return resolve({ data: null })
        }
        return resolve({ data: match() })
      }
      return b
    },
  }
  return { db: db as never, rows }
}

const K = { accountId: 'a', conversationId: 'c', audience: 'team' as const }
const T0 = new Date('2026-12-29T10:00:00Z')
const at = (min: number) => new Date(T0.getTime() + min * 60_000)

describe('back-off', () => {
  it('doubles the gap from 5 minutes, caps at 4 hours and stops after six emails', () => {
    expect(GAPS_MIN).toEqual([5, 10, 20, 40, 80])
    expect([1, 2, 3, 4, 5, 6, 7].map((n) => gapMs(n) / 60_000)).toEqual([5, 10, 20, 40, 80, CAP_MIN, CAP_MIN])
    expect(MAX_ALERTS).toBe(6)
  })
  it('decides first, hold, send and stop', () => {
    expect(decide(null, T0)).toBe('first')
    const row = { streak: 1, pending: 0, next_alert_at: at(5).toISOString() }
    expect(decide(row, at(4))).toBe('hold')
    expect(decide(row, at(5))).toBe('send')
    expect(decide({ ...row, streak: 6 }, at(500))).toBe('stop')
  })
  it('previews one short line', () => {
    expect(previewOf('  hello\n\n  there  ')).toBe('hello there')
    expect(previewOf('x'.repeat(300))).toHaveLength(140)
    expect(previewOf(null)).toBe('[image]')
  })
})

describe('noteUnseen', () => {
  it('emails at once for the first message and only counts the next ones inside the window', async () => {
    const { db, rows } = fakeDb()
    const send = vi.fn(async () => undefined)
    expect(await noteUnseen(db, { ...K, preview: 'hi', now: T0 }, send)).toBe('sent')
    expect(send).toHaveBeenLastCalledWith({ streak: 1, count: 1, preview: 'hi' })
    expect(await noteUnseen(db, { ...K, preview: 'hello?', now: at(1) }, send)).toBe('held')
    expect(await noteUnseen(db, { ...K, preview: 'anyone?', now: at(2) }, send)).toBe('held')
    expect(send).toHaveBeenCalledTimes(1)
    expect(rows[0]).toMatchObject({ streak: 1, pending: 2, preview: 'anyone?' })
  })
  it('sends one reminder with the count when the gap has passed, and the next gap is twice as long', async () => {
    const { db, rows } = fakeDb()
    const send = vi.fn(async () => undefined)
    await noteUnseen(db, { ...K, preview: 'a', now: T0 }, send)
    await noteUnseen(db, { ...K, preview: 'b', now: at(1) }, send)
    expect(await noteUnseen(db, { ...K, preview: 'c', now: at(6) }, send)).toBe('sent')
    expect(send).toHaveBeenLastCalledWith({ streak: 2, count: 2, preview: 'c' })
    expect(new Date(rows[0]!.next_alert_at).getTime()).toBe(at(6 + 10).getTime())
    expect(rows[0]).toMatchObject({ streak: 2, pending: 0 })
  })
  it('stops after six emails', async () => {
    const { db, rows } = fakeDb()
    const send = vi.fn(async () => undefined)
    let t = 0
    for (let i = 0; i < 6; i++) {
      await noteUnseen(db, { ...K, preview: 'm', now: at(t) }, send)
      t += 300
    }
    expect(send).toHaveBeenCalledTimes(6)
    expect(await noteUnseen(db, { ...K, preview: 'again', now: at(t + 1000) }, send)).toBe('stopped')
    expect(send).toHaveBeenCalledTimes(6)
    expect(rows[0]!.streak).toBe(6)
  })
  it('starts a fresh streak with an email at once after a reset, and keeps the two sides apart', async () => {
    const { db } = fakeDb()
    const send = vi.fn(async () => undefined)
    await noteUnseen(db, { ...K, preview: 'a', now: T0 }, send)
    expect(await noteUnseen(db, { ...K, audience: 'visitor', preview: 'r', now: at(1) }, send)).toBe('sent')
    await resetStreak(db, 'c', 'team')
    expect(await noteUnseen(db, { ...K, preview: 'b', now: at(2) }, send)).toBe('sent')
    expect(send).toHaveBeenCalledTimes(3)
  })
})
