import { describe, expect, it, vi } from 'vitest'
vi.mock('@/lib/email/queue', () => ({ queueTemplateStatusEmails: vi.fn(async () => 0) }))

import { queueTemplateStatusEmails } from '@/lib/email/queue'
import { alertKindForStatus, alertTemplateChange, templateAlertText } from './template-alerts'

describe('alertKindForStatus', () => {
  it('only alerts on outcomes', () => {
    expect(alertKindForStatus('APPROVED')).toBe('approved')
    expect(alertKindForStatus('REJECTED')).toBe('rejected')
    expect(alertKindForStatus('PAUSED')).toBe('paused')
    expect(alertKindForStatus('DISABLED')).toBe('disabled')
    expect(alertKindForStatus('PENDING')).toBeNull()
    expect(alertKindForStatus('DRAFT')).toBeNull()
  })
})

describe('templateAlertText', () => {
  it('names the number and includes the rejection reason', () => {
    const t = templateAlertText('rejected', 'otp', 'Sales line', 'INVALID_FORMAT')
    expect(t.title).toContain('otp')
    expect(t.body).toContain('Sales line')
    expect(t.body).toContain('INVALID_FORMAT')
  })
})

function fakeDb(opts: { configs: unknown[]; recent: number; members: unknown[] }) {
  const inserted: unknown[] = []
  const db = {
    from: (table: string) => {
      const b: Record<string, unknown> = {}
      b.select = (_c?: string, o?: { head?: boolean }) => {
        if (table === 'notifications') {
          const q: Record<string, unknown> = {}
          q.eq = () => q
          q.gte = async () => ({ count: opts.recent })
          return q
        }
        const q: Record<string, unknown> = {}
        q.eq = () => (table === 'whatsapp_config' ? Promise.resolve({ data: opts.configs }) : q)
        q.in = async () => ({ data: opts.members })
        void o
        return q
      }
      b.insert = async (rows: unknown[]) => { inserted.push(...rows) }
      return b
    },
  }
  return { db: db as never, inserted }
}

describe('alertTemplateChange', () => {
  const base = { accountId: 'a', templateId: 't', name: 'otp', kind: 'approved' as const, whatsappConfigId: 'c1' }

  it('notifies each owner and admin', async () => {
    const { db, inserted } = fakeDb({ configs: [{ id: 'c1', label: null }], recent: 0, members: [{ user_id: 'u1' }, { user_id: 'u2' }] })
    await alertTemplateChange(db, base)
    expect(inserted).toHaveLength(2)
    expect(inserted[0]).toMatchObject({ account_id: 'a', user_id: 'u1', type: 'template_approved' })
    expect(queueTemplateStatusEmails).toHaveBeenCalledWith(db, 'a', expect.objectContaining({ templateId: 't', status: 'approved', template: 'otp' }))
  })

  it('stays quiet when the same alert was just sent (webhook redelivery)', async () => {
    vi.mocked(queueTemplateStatusEmails).mockClear()
    const { db, inserted } = fakeDb({ configs: [], recent: 1, members: [{ user_id: 'u1' }] })
    await alertTemplateChange(db, base)
    expect(inserted).toHaveLength(0)
    expect(queueTemplateStatusEmails).not.toHaveBeenCalled()
  })

  it('never throws', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await expect(alertTemplateChange({ from: () => { throw new Error('db down') } } as never, base)).resolves.toBeUndefined()
  })
})
