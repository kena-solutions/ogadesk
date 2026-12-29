import type { SupabaseClient } from '@supabase/supabase-js'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const send = vi.hoisted(() => vi.fn())
vi.mock('@/lib/channels/dispatch', () => ({ sendEmailMessage: send }))

import { EMAIL_AUTOMATION_DAILY_CAP, sendAutomationEmail } from './email-send'

const db = (count: number) => {
  const chain = { select: () => chain, eq: () => chain, gte: async () => ({ count, error: null }) }
  return { from: () => chain } as unknown as SupabaseClient
}

beforeEach(() => send.mockReset().mockResolvedValue({ messageId: 'm', externalId: 'x' }))

describe('sendAutomationEmail', () => {
  it('marks the reply as automatic so another auto-responder stays quiet', async () => {
    await expect(sendAutomationEmail(db(0), 'a', 'c', 'Hi')).resolves.toEqual({ whatsapp_message_id: 'x' })
    expect(send.mock.calls[0][3]).toMatchObject({ bot: true, autoSubmitted: true, contentText: 'Hi' })
  })

  it('stops at the daily cap', async () => {
    await expect(sendAutomationEmail(db(EMAIL_AUTOMATION_DAILY_CAP), 'a', 'c', 'Hi')).rejects.toThrow('Not sent')
    expect(send).not.toHaveBeenCalled()
  })
})
