import { describe, expect, it } from 'vitest'

import type { MessageTemplate } from '@/types'

import type { EmailTemplateSummary } from './email-templates'
import { appliesTo, bulkCounts, filterTemplateRows, fromEmail, fromSms, fromWhatsApp, NO_TEMPLATE_FILTERS, parseColumnPrefs, sortRows, waEdit, type TemplateRow } from './rows'
import type { SmsTemplate } from './sms-templates'

const wa = (x: Partial<MessageTemplate> = {}): MessageTemplate => ({ id: 'w1', user_id: 'u', name: 'welcome', category: 'Marketing', language: 'en_US', body_text: 'Hello {{1}},\n  welcome to us', status: 'APPROVED', meta_template_id: 'm1', created_at: '2026-12-01T10:00:00Z', ...x }) as MessageTemplate
const em = (x: Partial<EmailTemplateSummary> = {}): EmailTemplateSummary => ({ id: 'e1', name: 'Order confirmed', subject: 'Thanks', status: 'ready', issues: [], review_note: null, editor: 'blocks', category: 'transactional', preview: 'Your order is on its way', updated_at: '2026-12-20T10:00:00Z', ...x })
const sm = (x: Partial<SmsTemplate> = {}): SmsTemplate => ({ id: 's1', name: 'OTP', body: 'Your code is 1234', status: 'review', issues: [], review_note: null, category: 'transactional', params: [], updated_at: '2026-12-25T10:00:00Z', ...x })

describe('row mapping', () => {
  it('WhatsApp: lower-cased category and status, one-line preview, no link', () => {
    const r = fromWhatsApp(wa())
    expect(r).toMatchObject({ channel: 'whatsapp', category: 'marketing', status: 'approved', preview: 'Hello {{1}}, welcome to us', language: 'en_US', href: null })
    expect(r.wa).toEqual({ edit: 'edit', retry: false, onMeta: true })
  })
  it('email: subject and the start of the body; SMS: the text; both link to their editor', () => {
    expect(fromEmail(em())).toMatchObject({ channel: 'email', category: 'transactional', preview: 'Thanks - Your order is on its way', href: '/message-templates/email/e1' })
    expect(fromSms(sm())).toMatchObject({ channel: 'sms', preview: 'Your code is 1234', href: '/message-templates/sms/s1', status: 'review' })
  })
  it('older rows without a category count as marketing', () => {
    expect(fromEmail(em({ category: undefined as never })).category).toBe('marketing')
  })
  it('WhatsApp edit rules match the old cards', () => {
    expect(waEdit({ status: 'APPROVED', category: 'Utility', meta_template_id: 'm' })).toBe('edit')
    expect(waEdit({ status: 'APPROVED', category: 'Authentication', meta_template_id: 'm' })).toBeNull()
    expect(waEdit({ status: 'DRAFT', category: 'Utility', meta_template_id: undefined })).toBe('draft')
    expect(waEdit({ status: 'REJECTED', category: 'Utility', meta_template_id: 'm' })).toBe('resubmit')
    expect(waEdit({ status: 'PENDING', category: 'Utility', meta_template_id: 'm' })).toBe('view')
  })
  it('newest change first', () => {
    expect(sortRows([fromEmail(em()), fromSms(sm()), fromWhatsApp(wa())]).map((r) => r.channel)).toEqual(['sms', 'email', 'whatsapp'])
  })
})

describe('filterTemplateRows', () => {
  const rows = [fromWhatsApp(wa()), fromEmail(em()), fromSms(sm())]
  const f = (p: Partial<typeof NO_TEMPLATE_FILTERS>) => filterTemplateRows(rows, { ...NO_TEMPLATE_FILTERS, ...p }, new Date('2026-12-28T12:00:00'))
  it('searches the name and the message', () => {
    expect(f({ search: 'welcome' }).map((r) => r.id)).toEqual(['w1'])
    expect(f({ search: 'on its way' }).map((r) => r.id)).toEqual(['e1'])
    expect(f({ search: 'nothing' })).toEqual([])
  })
  it('filters by channel, category and status together', () => {
    expect(f({ channels: ['email', 'sms'] })).toHaveLength(2)
    expect(f({ categories: ['transactional'] }).map((r) => r.id)).toEqual(['e1', 's1'])
    expect(f({ categories: ['transactional'], statuses: ['review'] }).map((r) => r.id)).toEqual(['s1'])
  })
  it('filters by when it last changed', () => {
    expect(f({ date: '7d' }).map((r) => r.id)).toEqual(['s1'])
    expect(f({ date: '30d' }).map((r) => r.id)).toEqual(['w1', 'e1', 's1'])
    expect(f({ date: 'custom', from: '2026-12-24', to: '2026-12-25' }).map((r) => r.id)).toEqual(['s1'])
  })
})

describe('bulk actions on a mixed selection', () => {
  const failed = fromWhatsApp(wa({ id: 'w2', status: 'DRAFT', meta_template_id: undefined }))
  const rows: TemplateRow[] = [fromWhatsApp(wa()), failed, fromEmail(em()), fromSms(sm())]
  it('fits each action to the right rows', () => {
    expect(bulkCounts(rows)).toEqual({ duplicate: 2, category: 2, retry: 1, delete: 4 })
    expect(appliesTo('duplicate', rows[0]!)).toBe(false)
    expect(appliesTo('retry', failed)).toBe(true)
    expect(appliesTo('retry', rows[2]!)).toBe(false)
  })
  it('a selection with only WhatsApp approved rows can only be deleted', () => {
    expect(bulkCounts([rows[0]!])).toEqual({ duplicate: 0, category: 0, retry: 0, delete: 1 })
  })
})

describe('column preferences', () => {
  it('uses the defaults for nothing or bad data, and keeps only real columns', () => {
    expect(parseColumnPrefs(null)).toEqual(['language', 'number'])
    expect(parseColumnPrefs('not json')).toEqual(['language', 'number'])
    expect(parseColumnPrefs('{"hidden":["preview","bogus"]}')).toEqual(['preview'])
    expect(parseColumnPrefs('{"hidden":[]}')).toEqual([])
  })
})
