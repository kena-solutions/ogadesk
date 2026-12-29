import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  sms: vi.fn(),
  email: vi.fn(),
  createEmail: vi.fn(),
  createSms: vi.fn(),
  start: vi.fn(),
  tpl: { current: null as null | Record<string, unknown> },
  campaign: { current: null as null | Record<string, unknown> },
}))

vi.mock('@/lib/templates/transactional', () => ({
  sendTransactionalSms: h.sms,
  sendTransactionalEmail: h.email,
  TransactionalError: class TransactionalError extends Error {},
}))
vi.mock('@/lib/channels/email/campaign', () => ({
  CampaignError: class CampaignError extends Error { constructor(readonly code: string, m: string) { super(m) } },
  createCampaign: h.createEmail,
  startCampaign: h.start,
}))
vi.mock('@/lib/channels/sms/campaign', () => ({ createSmsCampaign: h.createSms }))

import { CampaignError } from '@/lib/channels/email/campaign'
import { sendChannelWelcome } from './welcome'

const db = {
  from: (table: string) => {
    const b: Record<string, unknown> = {}
    for (const m of ['select', 'eq', 'limit']) b[m] = () => b
    b.maybeSingle = async () => ({ data: table === 'campaigns' ? h.campaign.current : h.tpl.current })
    return b
  },
} as never

const input = { formName: 'Gym join', submissionId: 'abcdef12-0000', contactId: 'c1', phone: '+2348031234567', email: 'ada@x.test', values: { order_id: 'A1' } }
const tx = { id: 't1', name: 'Order', category: 'transactional', status: 'ready' }
const mk = { id: 't2', name: 'Promo', category: 'marketing', status: 'ready' }

beforeEach(() => {
  Object.values(h).forEach((f) => typeof f === 'function' && (f as ReturnType<typeof vi.fn>).mockReset())
  h.tpl.current = tx
  h.campaign.current = null
  h.createEmail.mockResolvedValue({ id: 'camp-e' })
  h.createSms.mockResolvedValue({ id: 'camp-s' })
})

describe('sendChannelWelcome', () => {
  it('sends a transactional SMS to the lead with the mapped values, once per submission', async () => {
    await sendChannelWelcome(db, 'a', { channel: 'sms', name: 'Order', language: '', templateId: 't1' }, input)
    expect(h.sms).toHaveBeenCalledWith(db, 'a', { to: '+2348031234567', template: { id: 't1', params: { order_id: 'A1' } }, contactId: 'c1', idempotencyKey: 'form-welcome:abcdef12-0000' })
    expect(h.email).not.toHaveBeenCalled()
  })
  it('sends a transactional email to the lead’s address', async () => {
    await sendChannelWelcome(db, 'a', { channel: 'email', name: 'Order', language: '', templateId: 't1' }, input)
    expect(h.email).toHaveBeenCalledWith(db, 'a', expect.objectContaining({ to: 'ada@x.test', contactId: 'c1' }))
  })
  it('skips when the lead gave no number or address', async () => {
    expect(await sendChannelWelcome(db, 'a', { channel: 'sms', name: 'x', language: '', templateId: 't1' }, { ...input, phone: undefined })).toBe('no phone number')
    expect(await sendChannelWelcome(db, 'a', { channel: 'email', name: 'x', language: '', templateId: 't1' }, { ...input, email: ' ' })).toBe('no email address')
    expect(h.sms).not.toHaveBeenCalled()
  })
  it('refuses a template that is gone or not ready', async () => {
    h.tpl.current = null
    await expect(sendChannelWelcome(db, 'a', { channel: 'sms', name: 'x', language: '', templateId: 't1' }, input)).rejects.toThrow(/no longer exists/)
    h.tpl.current = { ...tx, status: 'review' }
    await expect(sendChannelWelcome(db, 'a', { channel: 'sms', name: 'x', language: '', templateId: 't1' }, input)).rejects.toThrow(/not ready/)
  })
  it('sends a marketing template as a campaign of this one lead', async () => {
    h.tpl.current = mk
    await sendChannelWelcome(db, 'a', { channel: 'email', name: 'Promo', language: '', templateId: 't2' }, input)
    expect(h.createEmail).toHaveBeenCalledWith(db, 'a', null, expect.objectContaining({ templateId: 't2', name: 'Form welcome: Gym join #abcdef12' }))
    expect(h.start).toHaveBeenCalledWith(db, 'a', 'camp-e', { contactIds: ['c1'] })
    h.start.mockClear()
    await sendChannelWelcome(db, 'a', { channel: 'sms', name: 'Promo', language: '', templateId: 't2' }, input)
    expect(h.createSms).toHaveBeenCalled()
    expect(h.start).toHaveBeenCalledWith(db, 'a', 'camp-s', { contactIds: ['c1'] })
    expect(h.sms).not.toHaveBeenCalled()
  })
  it('does not send a marketing welcome twice for the same submission, or to someone who cannot be messaged', async () => {
    h.tpl.current = mk
    h.campaign.current = { id: 'old' }
    expect(await sendChannelWelcome(db, 'a', { channel: 'sms', name: 'x', language: '', templateId: 't2' }, input)).toBe('already sent')
    h.campaign.current = null
    h.start.mockRejectedValue(new CampaignError('no_recipients', 'none'))
    expect(await sendChannelWelcome(db, 'a', { channel: 'sms', name: 'x', language: '', templateId: 't2' }, input)).toMatch(/not messaged/)
  })
  it('passes the contact tags filled from the answers to both kinds of send', async () => {
    const contactValues = { first_name: 'Ada' }
    await sendChannelWelcome(db, 'a', { channel: 'sms', name: 'x', language: '', templateId: 't1' }, { ...input, contactValues })
    expect(h.sms).toHaveBeenCalledWith(db, 'a', expect.objectContaining({ contactValues }))
    h.tpl.current = mk
    await sendChannelWelcome(db, 'a', { channel: 'email', name: 'x', language: '', templateId: 't2' }, { ...input, contactValues })
    expect(h.createEmail).toHaveBeenCalledWith(db, 'a', null, expect.objectContaining({ contactValues }))
  })
})
