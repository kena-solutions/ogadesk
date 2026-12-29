import { describe, expect, it } from 'vitest'

import { createPrompt as whatsappPrompt } from '@/lib/whatsapp/ai-template'

import { createPrompt as smsPrompt } from './ai-sms'
import { catalogPrompt, fixTags, whatsappSourcesPrompt, type PersonalizeCatalog } from './personalize-catalog'

const catalog: PersonalizeCatalog = { customFields: [{ name: 'Course' }, { name: 'Start date', type: 'date' }], tags: ['VIP'] }

describe('catalogPrompt', () => {
  it('auto gives both the transactional and the marketing rule', () => {
    const p = catalogPrompt(catalog, { transactional: 'auto' })
    expect(p).toContain('If you choose the transactional category')
    expect(p).toContain('{{param.otp_code}}')
    expect(p).toContain('If you choose the marketing category')
  })
  it('lists the real contact fields, custom fields, tags and date tags', () => {
    const p = catalogPrompt(catalog, { transactional: false })
    for (const f of ['{{first_name}}', '{{last_name}}', '{{company}}', '{{business_name}}', '"Course"', '"Start date" (a date: add | as: date)', '"VIP"', '{{date: greeting}}', '{{date: weekend}}']) expect(p).toContain(f)
    expect(p).toContain('Never use {{param.*}}')
    expect(p).not.toContain('{{param.otp_code}}')
  })
  it('teaches the exact parameter form to transactional messages and reuses known parameters', () => {
    const p = catalogPrompt(catalog, { transactional: true, knownParams: ['order_id'] })
    expect(p).toContain('{{param.otp_code}}')
    expect(p).toContain('never {{otp_code}}')
    expect(p).toContain('{{param.order_id}}')
    expect(p).toContain('NOT a parameter')
  })
  it('says so when the workspace has no custom fields', () => {
    expect(catalogPrompt({ customFields: [], tags: [] }, { transactional: false })).toContain('no custom fields')
  })
  it('is what the SMS and WhatsApp writers are told too', () => {
    expect(smsPrompt('Acme', 'transactional', catalog)).toContain('{{param.otp_code}}')
    expect(smsPrompt('Acme', 'transactional', catalog)).toContain('"Course"')
    const wa = whatsappPrompt('Acme', catalog)
    expect(wa).toContain('"Course"')
    expect(wa).toContain('"param"')
    expect(whatsappSourcesPrompt({ customFields: [], tags: [] })).toContain('never use custom')
  })
})

describe('fixTags', () => {
  const tx = { transactional: true, customFields: ['Course'] }
  const mk = { transactional: false, customFields: ['Course'] }
  it('turns a bare name into a parameter in a transactional message, and removes it from a marketing one', () => {
    expect(fixTags('Code {{otp_code}} and {{ code | default: "000000" }}', tx)).toBe('Code {{param.otp_code}} and {{param.code | default: "000000"}}')
    expect(fixTags('Code {{otp_code}} now', mk)).toBe('Code now')
  })
  it('repairs param spellings', () => {
    expect(fixTags('{{params.order_id}} {{param: Ref}}', tx)).toBe('{{param.order_id}} {{param.ref}}')
  })
  it('keeps good tags and parameters (transactional only)', () => {
    expect(fixTags('Hi {{first_name | default: "there"}} {{param.code}} {{date: greeting}} {{business_name}}', tx)).toBe('Hi {{first_name | default: "there"}} {{param.code}} {{date: greeting}} {{business_name}}')
    expect(fixTags('{{param.code}}', mk)).toBe('')
  })
  it('removes a custom field the workspace does not have, keeps a real one', () => {
    expect(fixTags('{{custom: "Course"}} {{custom: "Nope"}}', tx)).toBe('{{custom: "Course"}} ')
  })
  it('removes anything else, and leaves text without tags exactly as it is', () => {
    expect(fixTags('a {{ Bad Tag! }} b', tx)).toBe('a b')
    expect(fixTags('two  spaces stay', tx)).toBe('two  spaces stay')
  })
  it('keeps positional blanks for WhatsApp when asked', () => {
    expect(fixTags('Hi {{1}} {{otp}}', { transactional: false, keepPositional: true })).toBe('Hi {{1}} ')
  })
})
