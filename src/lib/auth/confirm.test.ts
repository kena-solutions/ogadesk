import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/api-keys/secrets', () => ({ passwordIsCorrect: vi.fn(async (_e: string, p: string) => p === 'right') }))
vi.mock('@/lib/email/queue', () => ({ queueConfirmCodeEmail: vi.fn(async () => true) }))

import { checkConfirm, codeIsCorrect, confirmMethodOf, maskEmail, sendConfirmCode } from './confirm'

describe('confirmMethodOf', () => {
  it('uses the password for an email login, the code for Google only', () => {
    expect(confirmMethodOf({ id: 'u', email: 'a@b.com', app_metadata: { providers: ['email'] } })).toBe('password')
    expect(confirmMethodOf({ id: 'u', email: 'a@b.com', app_metadata: { providers: ['google', 'email'] } })).toBe('password')
    expect(confirmMethodOf({ id: 'u', email: 'a@b.com', app_metadata: { providers: ['google'] } })).toBe('code')
    expect(confirmMethodOf({ id: 'u', email: 'a@b.com', app_metadata: { provider: 'google' } })).toBe('code')
    expect(confirmMethodOf({ id: 'u', email: 'a@b.com' })).toBe('code')
  })
})

describe('maskEmail', () => {
  it('keeps the first letter and the host', () => expect(maskEmail('kena@gmail.com')).toBe('k***@gmail.com'))
})

/** A tiny confirm_codes table: enough for the code's life (save, try, use up, give up). */
function store() {
  let row: { user_id: string; code_hash: string; attempts: number; expires_at: string; created_at: string } | null = null
  const q = (op: 'select' | 'delete' | 'update', patch?: Record<string, unknown>) => {
    const f: Record<string, unknown> = {}
    const chain = {
      eq: (k: string, v: unknown) => ((f[k] = v), chain),
      select: () => chain,
      maybeSingle: async () => ({ data: row }),
      then: (done: (r: unknown) => unknown) => {
        const hit = row && Object.entries(f).every(([k, v]) => (row as Record<string, unknown>)[k] === v)
        if (op === 'delete') {
          const gone = hit ? [{ user_id: row!.user_id }] : []
          if (hit) row = null
          return done({ data: gone })
        }
        if (op === 'update' && hit) row = { ...row!, ...(patch as object) }
        return done({ data: null })
      },
    }
    return chain
  }
  const db = {
    from: () => ({
      select: () => q('select'),
      delete: () => q('delete'),
      update: (p: Record<string, unknown>) => q('update', p),
      upsert: async (r: NonNullable<typeof row>) => ((row = r), { error: null }),
    }),
  }
  return { db: db as never, get: () => row, age: (ms: number) => { row = { ...row!, expires_at: new Date(Date.now() - ms).toISOString() } } }
}

const google = { id: 'u1', email: 'a@b.com', app_metadata: { providers: ['google'] } }

describe('the emailed code', () => {
  it('works once, then is used up', async () => {
    const s = store()
    let sent = ''
    const { queueConfirmCodeEmail } = await import('@/lib/email/queue')
    vi.mocked(queueConfirmCodeEmail).mockImplementationOnce(async (_d, _u, _e, code) => ((sent = code), true))
    expect(await sendConfirmCode(s.db, google)).toBe('sent')
    expect(sent).toMatch(/^\d{6}$/)
    expect(s.get()!.code_hash).not.toContain(sent) // only a hash is kept
    expect(await codeIsCorrect(s.db, 'u1', sent)).toBe(true)
    expect(await codeIsCorrect(s.db, 'u1', sent)).toBe(false)
  })
  it('does not accept a wrong or malformed code, and gives up after five tries', async () => {
    const s = store()
    let sent = ''
    const { queueConfirmCodeEmail } = await import('@/lib/email/queue')
    vi.mocked(queueConfirmCodeEmail).mockImplementationOnce(async (_d, _u, _e, code) => ((sent = code), true))
    await sendConfirmCode(s.db, google)
    const wrong = sent === '000000' ? '111111' : '000000'
    expect(await codeIsCorrect(s.db, 'u1', 'abc')).toBe(false)
    for (let i = 0; i < 5; i++) expect(await codeIsCorrect(s.db, 'u1', wrong)).toBe(false)
    expect(await codeIsCorrect(s.db, 'u1', sent)).toBe(false) // too many tries: even the right code is refused
  })
  it('expires', async () => {
    const s = store()
    let sent = ''
    const { queueConfirmCodeEmail } = await import('@/lib/email/queue')
    vi.mocked(queueConfirmCodeEmail).mockImplementationOnce(async (_d, _u, _e, code) => ((sent = code), true))
    await sendConfirmCode(s.db, google)
    s.age(60 * 60_000)
    expect(await codeIsCorrect(s.db, 'u1', sent)).toBe(false)
  })
  it('is not sent twice within a moment', async () => {
    const s = store()
    expect(await sendConfirmCode(s.db, google)).toBe('sent')
    expect(await sendConfirmCode(s.db, google)).toBe('wait')
  })
})

describe('checkConfirm', () => {
  it('checks the password for password people and ignores a code they send', async () => {
    const user = { id: 'u1', email: 'a@b.com', app_metadata: { providers: ['email'] } }
    expect(await checkConfirm({} as never, user, { password: 'right' })).toBe(true)
    expect(await checkConfirm({} as never, user, { password: 'bad' })).toBe(false)
    expect(await checkConfirm({} as never, user, { code: '123456' })).toBe(false)
  })
  it('never accepts a password for a Google-only person', async () => {
    expect(await checkConfirm(store().db, google, { password: 'right' })).toBe(false)
  })
})
