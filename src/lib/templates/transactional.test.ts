import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('./email-templates', () => ({ getEmailTemplate: vi.fn() }))
vi.mock('./sms-templates', () => ({ getSmsTemplate: vi.fn() }))
vi.mock('@/lib/channels/email/from', () => ({ listFromOptions: vi.fn(), pickFrom: vi.fn() }))
vi.mock('./email-test', () => ({ deliverTemplateEmail: vi.fn() }))
vi.mock('@/lib/channels/sms/access', () => ({ smsAccess: vi.fn() }))
vi.mock('@/lib/channels/sms/rates', async (orig) => ({ ...(await orig<typeof import('@/lib/channels/sms/rates')>()), loadRates: vi.fn() }))
vi.mock('@/lib/channels/sms/campaign', () => ({ listSmsSenders: vi.fn(), senderFor: vi.fn() }))
vi.mock('@/lib/channels/sms/limits', () => ({ sendGate: vi.fn() }))
vi.mock('@/lib/channels/sms/africastalking', async (orig) => ({ ...(await orig<typeof import('@/lib/channels/sms/africastalking')>()), platformAt: vi.fn() }))
vi.mock('@/lib/outbound/queue', () => ({ reserveOutbound: vi.fn(), updateOutbound: vi.fn() }))
vi.mock('./tag-values', () => ({ loadTagValues: vi.fn(async () => ({})) }))
vi.mock('./transactional-events', () => ({ recordTransactionalSend: vi.fn() }))

import { listFromOptions, pickFrom } from '@/lib/channels/email/from'
import { loadRates } from '@/lib/channels/sms/rates'
import { smsAccess } from '@/lib/channels/sms/access'
import { listSmsSenders, senderFor } from '@/lib/channels/sms/campaign'
import { sendGate } from '@/lib/channels/sms/limits'
import { platformAt } from '@/lib/channels/sms/africastalking'
import { reserveOutbound } from '@/lib/outbound/queue'

import { recordTransactionalSend } from './transactional-events'
import { loadTagValues } from './tag-values'

import { deliverTemplateEmail } from './email-test'
import { getEmailTemplate } from './email-templates'
import { getSmsTemplate } from './sms-templates'
import { tagKey } from './variable-tags'
import { sendTransactionalEmail, sendTransactionalSms, TransactionalError } from './transactional'

function fakeDb(rpc: (name: string) => unknown = () => ({ data: { free: 0, paid: 1 }, error: null }), contact: unknown = null) {
  const chain: Record<string, unknown> = {}
  for (const m of ['select', 'eq', 'ilike', 'in', 'limit']) chain[m] = () => chain
  chain.maybeSingle = async () => ({ data: contact })
  const calls: string[] = []
  return { db: { from: () => chain, rpc: async (name: string) => (calls.push(name), rpc(name)) } as never, calls }
}

const params = [{ key: 'order_id', sample: 'A1' }, { key: 'amount', sample: '5' }]
const base = { id: 't1', category: 'transactional', status: 'ready', params }
const TPL = '3f1c9a52-8b1e-4d6e-9a41-2b7e5c0d1f11'

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(reserveOutbound).mockResolvedValue({ id: 'slot' })
  vi.mocked(recordTransactionalSend).mockResolvedValue('send-1')
  vi.mocked(listFromOptions).mockResolvedValue([{ address: 'first@shop.com', name: 'Shop', senderId: 's1', mailboxId: null }, { address: 'box@shop.com', name: null, senderId: null, mailboxId: 'm1' }])
  vi.mocked(pickFrom).mockImplementation((async (_d: unknown, _a: string, addr: string) => {
    const options = await vi.mocked(listFromOptions)({} as never, 'a')
    return { option: options.find((o) => o.address === addr.toLowerCase()) ?? null, options }
  }) as never)
})

describe('transactional email', () => {
  const email = { ...base, subject: 'S', body: 'b', html: '<p>{{param.order_id}}</p>', category: 'transactional' }
  it('names the missing parameters', async () => {
    vi.mocked(getEmailTemplate).mockResolvedValue(email as never)
    await expect(sendTransactionalEmail(fakeDb().db, 'a', { to: 'x@y.test', template: { id: TPL, params: { order_id: '1' } } })).rejects.toMatchObject({ code: 'missing_params', message: expect.stringContaining('amount') })
  })
  it('refuses a marketing template and one that is not ready', async () => {
    vi.mocked(getEmailTemplate).mockResolvedValueOnce({ ...email, category: 'marketing' } as never)
    await expect(sendTransactionalEmail(fakeDb().db, 'a', { to: 'x@y.test', template: { id: TPL } })).rejects.toMatchObject({ code: 'not_transactional', status: 409 })
    vi.mocked(getEmailTemplate).mockResolvedValueOnce({ ...email, status: 'review' } as never)
    await expect(sendTransactionalEmail(fakeDb().db, 'a', { to: 'x@y.test', template: { id: TPL } })).rejects.toMatchObject({ code: 'template_not_approved' })
    vi.mocked(getEmailTemplate).mockResolvedValueOnce(null)
    await expect(sendTransactionalEmail(fakeDb().db, 'a', { to: 'x@y.test', template: { id: TPL } })).rejects.toMatchObject({ code: 'template_not_found', status: 404 })
  })
  it('checks the address and the template id', async () => {
    await expect(sendTransactionalEmail(fakeDb().db, 'a', { to: 'nope', template: { id: TPL } })).rejects.toMatchObject({ code: 'bad_request' })
    await expect(sendTransactionalEmail(fakeDb().db, 'a', { to: 'x@y.test', template: {} })).rejects.toMatchObject({ code: 'bad_request' })
  })
  it('sends with the caller\'s values, one ledger slot per Idempotency-Key', async () => {
    vi.mocked(getEmailTemplate).mockResolvedValue(email as never)
    vi.mocked(deliverTemplateEmail).mockResolvedValue({ sentTo: 'x@y.test', providerId: 'pm1' })
    const out = await sendTransactionalEmail(fakeDb().db, 'a', { to: ' x@y.test ', template: { id: TPL, params: { order_id: 'B7', amount: 9, extra: 'ignored' } }, idempotencyKey: 'k1' })
    expect(out).toEqual({ channel: 'email', status: 'sent', message_id: 'send-1', to: 'x@y.test' })
    expect(recordTransactionalSend).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ channel: 'email', providerId: 'pm1', recipient: 'x@y.test' }))
    expect(deliverTemplateEmail).toHaveBeenCalledWith(expect.anything(), 'a', email, 'x@y.test', expect.objectContaining({ keys: ['txn:email:k1'], subjectPrefix: '', params: { order_id: 'B7', amount: '9' } }))
  })
  it('sends from the address asked for, else the first one, and refuses a foreign address', async () => {
    vi.mocked(getEmailTemplate).mockResolvedValue({ ...email, params: [] } as never)
    vi.mocked(deliverTemplateEmail).mockResolvedValue({ sentTo: 'x@y.test', providerId: 'p' })
    await sendTransactionalEmail(fakeDb().db, 'a', { to: 'x@y.test', from: 'BOX@shop.com', template: { id: TPL } })
    expect(deliverTemplateEmail).toHaveBeenLastCalledWith(expect.anything(), 'a', expect.anything(), 'x@y.test', expect.objectContaining({ from: { senderId: null, mailboxId: 'm1' } }))
    await sendTransactionalEmail(fakeDb().db, 'a', { to: 'x@y.test', template: { id: TPL } })
    expect(deliverTemplateEmail).toHaveBeenLastCalledWith(expect.anything(), 'a', expect.anything(), 'x@y.test', expect.objectContaining({ from: { senderId: 's1', mailboxId: null } }))
    await expect(sendTransactionalEmail(fakeDb().db, 'a', { to: 'x@y.test', from: 'evil@other.com', template: { id: TPL } })).rejects.toMatchObject({ code: 'invalid_from', status: 400, message: expect.stringContaining('first@shop.com') })
  })
  it('keeps the template\'s own sender when no from is given', async () => {
    vi.mocked(getEmailTemplate).mockResolvedValue({ ...email, params: [], email_sender_id: 'own' } as never)
    vi.mocked(deliverTemplateEmail).mockResolvedValue({ sentTo: 'x@y.test', providerId: 'p' })
    await sendTransactionalEmail(fakeDb().db, 'a', { to: 'x@y.test', template: { id: TPL } })
    expect(deliverTemplateEmail).toHaveBeenLastCalledWith(expect.anything(), 'a', expect.anything(), 'x@y.test', expect.objectContaining({ from: undefined }))
  })
  it('needs contact_id when the template reads contact details, and sends nothing without it', async () => {
    vi.mocked(getEmailTemplate).mockResolvedValue({ ...email, params: [], html: '<p>Hi {{first_name}}</p>' } as never)
    await expect(sendTransactionalEmail(fakeDb().db, 'a', { to: 'x@y.test', template: { id: TPL } })).rejects.toMatchObject({ code: 'missing_contact', status: 400 })
    expect(deliverTemplateEmail).not.toHaveBeenCalled()
    await expect(sendTransactionalEmail(fakeDb().db, 'a', { to: 'x@y.test', contactId: 'nope', template: { id: TPL } })).rejects.toMatchObject({ code: 'bad_request' })
    await expect(sendTransactionalEmail(fakeDb().db, 'a', { to: 'x@y.test', contactId: '3f1c9a52-8b1e-4d6e-9a41-2b7e5c0d1f22', template: { id: TPL } })).rejects.toMatchObject({ code: 'contact_not_found', status: 404 })
  })
  it('fills contact details from the contact asked for, never from samples', async () => {
    vi.mocked(getEmailTemplate).mockResolvedValue({ ...email, params: [], html: '<p>Hi {{first_name}}</p>' } as never)
    vi.mocked(deliverTemplateEmail).mockResolvedValue({ sentTo: 'x@y.test', providerId: 'p' })
    vi.mocked(loadTagValues).mockResolvedValue({ sv_a: 'Rust' })
    const contact = { id: '3f1c9a52-8b1e-4d6e-9a41-2b7e5c0d1f22', name: 'Ada Obi', email: 'ada@y.test', phone: null, blocked_at: null }
    await sendTransactionalEmail(fakeDb(undefined, contact).db, 'a', { to: 'x@y.test', contactId: '3f1c9a52-8b1e-4d6e-9a41-2b7e5c0d1f22', template: { id: TPL } })
    expect(deliverTemplateEmail).toHaveBeenLastCalledWith(expect.anything(), 'a', expect.anything(), 'x@y.test', expect.objectContaining({ tagValues: { sv_a: 'Rust' }, contact: expect.objectContaining({ name: 'Ada Obi', first_name: 'Ada', phone: '' }) }))
    await expect(sendTransactionalEmail(fakeDb(undefined, { ...contact, blocked_at: 'x' }).db, 'a', { to: 'x@y.test', contactId: '3f1c9a52-8b1e-4d6e-9a41-2b7e5c0d1f22', template: { id: TPL } })).rejects.toMatchObject({ code: 'recipient_blocked' })
  })
  it('a template with only parameters needs no contact_id', async () => {
    vi.mocked(getEmailTemplate).mockResolvedValue({ ...email, params: [] } as never)
    vi.mocked(deliverTemplateEmail).mockResolvedValue({ sentTo: 'x@y.test', providerId: 'p' })
    await expect(sendTransactionalEmail(fakeDb().db, 'a', { to: 'x@y.test', template: { id: TPL } })).resolves.toMatchObject({ status: 'sent' })
  })
  it('says so when the same key was used before', async () => {
    vi.mocked(getEmailTemplate).mockResolvedValue({ ...email, params: [] } as never)
    vi.mocked(deliverTemplateEmail).mockResolvedValue({ sentTo: 'x@y.test', duplicate: true })
    const out = await sendTransactionalEmail(fakeDb().db, 'a', { to: 'x@y.test', template: { id: TPL }, idempotencyKey: 'k1' })
    expect(out.duplicate).toBe(true)
  })
})

describe('transactional sms', () => {
  const sms = { ...base, body: 'Order {{param.order_id}} of {{param.amount}} is paid.' }
  const ok = { order_id: 'A9', amount: '100' }
  function ready(send = vi.fn().mockResolvedValue([{ statusCode: 101, number: '+2348012345678', status: 'Success', cost: 'NGN 4', messageId: 'm1' }])) {
    vi.mocked(getSmsTemplate).mockResolvedValue(sms as never)
    vi.mocked(smsAccess).mockResolvedValue({ available: true } as never)
    vi.mocked(loadRates).mockResolvedValue([{ country: 'NG', dial_code: '234', credits_per_part: 2, cost_usd_per_part: null, allowed: true }])
    vi.mocked(listSmsSenders).mockResolvedValue([{ id: 's', value: 'ACME', countries: [] }, { id: 's2', value: 'OTHER', countries: [] }] as never)
    vi.mocked(senderFor).mockImplementation((async (_d: unknown, v: string) => {
      const options = [{ id: 's', value: 'ACME', countries: [] }, { id: 's2', value: 'OTHER', countries: [] }]
      return { sender: options.find((o) => o.value.toLowerCase() === v.toLowerCase()) ?? null, options }
    }) as never)
    vi.mocked(platformAt).mockResolvedValue({ send } as never)
    vi.mocked(sendGate).mockResolvedValue(null)
    return send
  }
  it('sends the filled text with no opt-out line, and takes the credits', async () => {
    const send = ready()
    const { db, calls } = fakeDb()
    const out = await sendTransactionalSms(db, 'a', { to: '+234 801 234 5678', template: { id: TPL, params: ok } })
    expect(out).toMatchObject({ channel: 'sms', status: 'sent', message_id: 'send-1', to: '+2348012345678', parts: 1, credits: 2 })
    expect(recordTransactionalSend).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ channel: 'sms', providerId: 'm1', recipient: '+2348012345678' }))
    expect(send).toHaveBeenCalledWith({ message: 'Order A9 of 100 is paid.', senderId: 'ACME', to: ['+2348012345678'] })
    expect(calls).toEqual(['claim_sms_credits'])
  })
  it('sends from the sender ID asked for, and refuses one that is not offered', async () => {
    const send = ready()
    const { db, calls } = fakeDb()
    await sendTransactionalSms(db, 'a', { to: '+2348012345678', from: 'other', template: { id: TPL, params: ok } })
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ senderId: 'OTHER' }))
    await expect(sendTransactionalSms(db, 'a', { to: '+2348012345678', from: 'NOPE', template: { id: TPL, params: ok } })).rejects.toMatchObject({ code: 'invalid_from', status: 400, message: expect.stringContaining('ACME') })
    expect(calls).toEqual(['claim_sms_credits'])
  })
  it('uses the template\'s sender ID when no from is given, else the default', async () => {
    const send = ready()
    vi.mocked(getSmsTemplate).mockResolvedValue({ ...sms, sender_id: 's2' } as never)
    await sendTransactionalSms(fakeDb().db, 'a', { to: '+2348012345678', template: { id: TPL, params: ok } })
    expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ senderId: 'OTHER' }))
    await sendTransactionalSms(fakeDb().db, 'a', { to: '+2348012345678', from: 'acme', template: { id: TPL, params: ok } })
    expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ senderId: 'ACME' }))
    vi.mocked(getSmsTemplate).mockResolvedValue({ ...sms, sender_id: 'gone' } as never)
    await sendTransactionalSms(fakeDb().db, 'a', { to: '+2348012345678', template: { id: TPL, params: ok } })
    expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ senderId: 'ACME' }))
  })
  it('needs contact_id for contact details and fills them from that contact', async () => {
    const send = ready()
    vi.mocked(getSmsTemplate).mockResolvedValue({ ...sms, params: [], body: 'Hi {{first_name}}, {{custom: "Course"}}' } as never)
    const none = fakeDb()
    await expect(sendTransactionalSms(none.db, 'a', { to: '+2348012345678', template: { id: TPL } })).rejects.toMatchObject({ code: 'missing_contact', status: 400 })
    expect(none.calls).toEqual([])
    vi.mocked(loadTagValues).mockImplementation((async () => ({ [tagKey('custom: "Course"')]: 'Rust' })) as never)
    const { db } = fakeDb(undefined, { id: '3f1c9a52-8b1e-4d6e-9a41-2b7e5c0d1f22', name: 'Ada Obi', email: null, phone: '+2348012345678', blocked_at: null })
    await sendTransactionalSms(db, 'a', { to: '+2348012345678', contactId: '3f1c9a52-8b1e-4d6e-9a41-2b7e5c0d1f22', template: { id: TPL } })
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ message: 'Hi Ada, Rust' }))
  })
  it('refuses a missing parameter, a bad number and an unsupported country before taking anything', async () => {
    ready()
    const { db, calls } = fakeDb()
    await expect(sendTransactionalSms(db, 'a', { to: '+2348012345678', template: { id: TPL, params: { order_id: 'x' } } })).rejects.toMatchObject({ code: 'missing_params' })
    await expect(sendTransactionalSms(db, 'a', { to: '12', template: { id: TPL, params: ok } })).rejects.toMatchObject({ code: 'bad_request' })
    await expect(sendTransactionalSms(db, 'a', { to: '+14155550123', template: { id: TPL, params: ok } })).rejects.toMatchObject({ code: 'number_not_supported' })
    expect(calls).toEqual([])
  })
  it('402 without credits, and nothing is sent', async () => {
    const send = ready()
    await expect(sendTransactionalSms(fakeDb(() => ({ data: null, error: null })).db, 'a', { to: '+2348012345678', template: { id: TPL, params: ok } })).rejects.toMatchObject({ code: 'no_sms_credits', status: 402 })
    expect(send).not.toHaveBeenCalled()
  })
  it('gives the credits back when the number is rejected or the service is down', async () => {
    ready(vi.fn().mockResolvedValue([{ statusCode: 403, number: 'x', status: 'InvalidPhoneNumber', cost: '', messageId: '' }]))
    const a = fakeDb()
    await expect(sendTransactionalSms(a.db, 'a', { to: '+2348012345678', template: { id: TPL, params: ok } })).rejects.toMatchObject({ code: 'rejected', status: 422 })
    expect(a.calls).toEqual(['claim_sms_credits', 'release_sms_credits'])
    ready(vi.fn().mockResolvedValue([{ statusCode: 500, number: 'x', status: '', cost: '', messageId: '' }]))
    const b = fakeDb()
    await expect(sendTransactionalSms(b.db, 'a', { to: '+2348012345678', template: { id: TPL, params: ok } })).rejects.toMatchObject({ code: 'provider_error', status: 502 })
    expect(b.calls).toEqual(['claim_sms_credits', 'release_sms_credits'])
  })
  it('keeps the credits when there was no answer, and never sends twice', async () => {
    ready(vi.fn().mockRejectedValue(new Error('timeout')))
    const a = fakeDb()
    const out = await sendTransactionalSms(a.db, 'a', { to: '+2348012345678', template: { id: TPL, params: ok } })
    expect(out.status).toBe('unconfirmed')
    expect(a.calls).toEqual(['claim_sms_credits'])
    vi.mocked(reserveOutbound).mockResolvedValue({ existing: { status: 'uncertain', message_id: null, conversation_id: null } })
    const send = ready()
    const again = await sendTransactionalSms(fakeDb().db, 'a', { to: '+2348012345678', template: { id: TPL, params: ok }, idempotencyKey: 'k' })
    expect(again.duplicate).toBe(true)
    expect(send).not.toHaveBeenCalled()
  })
  it('is a TransactionalError', () => {
    expect(new TransactionalError('x', 'y', 400)).toBeInstanceOf(Error)
  })
})
