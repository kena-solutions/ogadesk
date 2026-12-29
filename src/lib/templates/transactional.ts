import type { SupabaseClient } from '@supabase/supabase-js'

import { loadRates, rateFor, smsNumber } from '@/lib/channels/sms/rates'
import { AtError, platformAt, verdictFor } from '@/lib/channels/sms/africastalking'
import { listSmsSenders, senderFor } from '@/lib/channels/sms/campaign'
import { preferSender } from '@/lib/channels/sms/sender-pick'
import { smsAccess } from '@/lib/channels/sms/access'
import { sendGate } from '@/lib/channels/sms/limits'
import { smsLength } from '@/lib/channels/sms/segments'
import { EmailDomainError } from '@/lib/channels/email/domains'
import { listFromOptions, pickFrom } from '@/lib/channels/email/from'
import { reserveOutbound, updateOutbound } from '@/lib/outbound/queue'

import { applyContactValues } from './contact-values'
import { deliverTemplateEmail } from './email-test'
import { getEmailTemplate } from './email-templates'
import { fillParams, missingParams } from './params'
import { recordTransactionalSend } from './transactional-events'
import { getSmsTemplate } from './sms-templates'
import { loadTagValues } from './tag-values'
import { fillVariables, type TemplateVariable } from './variables'
import { fillTags, usesContact } from './variable-tags'
import type { Contact } from '@/types'

// Sending a transactional email or SMS template to one person, for the public API. The caller's own parameter
// values fill the {{param.x}} tags. Nothing here adds an unsubscribe line: transactional messages (codes, receipts)
// must arrive whatever the person chose for marketing. Blocked contacts are still refused.

export class TransactionalError extends Error {
  constructor(readonly code: string, message: string, readonly status: number) {
    super(message)
    this.name = 'TransactionalError'
  }
}

const EMAIL = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/

export interface TransactionalResult {
  channel: 'email' | 'sms'
  status: 'sent' | 'unconfirmed'
  /** The id its delivery webhooks carry (`message_id`). Not given for a repeat. */
  message_id?: string
  to: string
  /** SMS only. */
  parts?: number
  credits?: number
  /** The same Idempotency-Key was used before: nothing was sent again. */
  duplicate?: boolean
}

type Raw = { id?: unknown; params?: unknown }

function readTemplate(raw: unknown): { id: string; params: Record<string, unknown> } {
  const t = (raw && typeof raw === 'object' ? raw : {}) as Raw
  if (typeof t.id !== 'string' || !/^[0-9a-f-]{36}$/i.test(t.id)) throw new TransactionalError('bad_request', "'template.id' is required", 400)
  const params = t.params && typeof t.params === 'object' && !Array.isArray(t.params) ? (t.params as Record<string, unknown>) : {}
  return { id: t.id, params }
}

function check(params: { key: string; sample: string }[], given: Record<string, unknown>) {
  const missing = missingParams(params, given)
  if (missing.length) throw new TransactionalError('missing_params', `Missing parameters: ${missing.join(', ')}`, 400)
  return Object.fromEntries(params.map((p) => [p.key, String(given[p.key])]))
}


type Known = { id: string; name: string | null; email: string | null; phone: string | null; blocked_at: string | null }
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * The saved contact a send is for. Details read from a contact need `contact_id` (the caller says who, we never guess
 * from the address); without them the address alone is only checked against the blocked list.
 */
async function contactFor(db: SupabaseClient, accountId: string, input: { contactId?: string; needs: boolean; channel: 'email' | 'sms'; to: string; alt?: string[] }): Promise<Known | null> {
  const cols = 'id, name, email, phone, blocked_at'
  if (input.contactId !== undefined && input.contactId !== '') {
    if (!UUID.test(input.contactId)) throw new TransactionalError('bad_request', "'contact_id' must be a contact id", 400)
    const { data } = await db.from('contacts').select(cols).eq('account_id', accountId).eq('id', input.contactId).limit(1).maybeSingle()
    if (!data) throw new TransactionalError('contact_not_found', 'No contact with this contact_id in your workspace', 404)
    return data as Known
  }
  if (input.needs) throw new TransactionalError('missing_contact', 'This template uses contact details (such as the name or a custom field). Send contact_id with the contact to use.', 400)
  const q = db.from('contacts').select(cols).eq('account_id', accountId)
  const { data } = await (input.channel === 'email' ? q.ilike('email', input.to) : q.in('phone', input.alt ?? [input.to])).limit(1).maybeSingle()
  return (data as Known | null) ?? null
}

/** The values for every tag: the four basic ones and each rich one, for this contact (or for nobody, when no details are needed). */
async function valuesFor(db: SupabaseClient, accountId: string, contact: Known | null, to: string, channel: 'email' | 'sms', sources: string[]) {
  const name = contact?.name?.trim() ?? ''
  const person = { id: contact?.id ?? '', name, email: channel === 'email' ? to : (contact?.email ?? ''), phone: channel === 'sms' ? to : (contact?.phone ?? '') }
  const tagValues = await loadTagValues(db, { accountId, contact: person as unknown as Contact, sources })
  const basic: Partial<Record<TemplateVariable, string>> = { name, first_name: name.split(/\s+/)[0] ?? '', email: person.email, phone: person.phone }
  return { tagValues, basic }
}

const ledgerKey = (channel: string, idempotencyKey?: string) => `txn:${channel}:${idempotencyKey ?? crypto.randomUUID()}`

export async function sendTransactionalEmail(db: SupabaseClient, accountId: string, input: { to: string; template: unknown; from?: string; contactId?: string; idempotencyKey?: string; contactValues?: Record<string, string> }): Promise<TransactionalResult> {
  const to = input.to.trim()
  if (!EMAIL.test(to) || to.length > 254) throw new TransactionalError('bad_request', "'to' must be an email address", 400)
  const { id, params: given } = readTemplate(input.template)
  let template = await getEmailTemplate(db, accountId, id)
  if (!template) throw new TransactionalError('template_not_found', 'Email template not found', 404)
  if (template.category !== 'transactional') throw new TransactionalError('not_transactional', 'Only transactional templates can be sent through the API', 409)
  if (template.status !== 'ready') throw new TransactionalError('template_not_approved', 'This template is not ready to send yet', 409)
  const params = check(template.params ?? [], given)
  if (input.contactValues) {
    const put = (text: string, html?: boolean) => applyContactValues(text, input.contactValues!, { html })
    template = { ...template, subject: put(template.subject), preview_text: put(template.preview_text ?? ''), body: put(template.body), html: put(template.html, true) }
  }

  // The sender: the request's `from`, else the template's own, else the first address the workspace can send from.
  let from: { senderId?: string | null; mailboxId?: string | null } | undefined
  if (input.from?.trim()) {
    const { option, options } = await pickFrom(db, accountId, input.from)
    if (!option) throw new TransactionalError('invalid_from', `'from' must be one of: ${options.map((o) => o.address).join(', ') || '(no verified sender yet)'}`, 400)
    from = { senderId: option.senderId, mailboxId: option.mailboxId }
  } else if (!template.email_sender_id && !template.mailbox_id) {
    const first = (await listFromOptions(db, accountId))[0]
    if (first) from = { senderId: first.senderId, mailboxId: first.mailboxId }
  }

  const needs = usesContact('email', template.subject, template.preview_text ?? '', template.body, template.html)
  const contact = await contactFor(db, accountId, { contactId: input.contactId, needs, channel: 'email', to })
  if (contact?.blocked_at) throw new TransactionalError('recipient_blocked', 'This contact is blocked', 422)
  const { tagValues, basic: values } = await valuesFor(db, accountId, contact, to, 'email', [template.subject, template.preview_text ?? '', template.body, template.html])
  try {
    const out = await deliverTemplateEmail(db, accountId, template, to, { keys: [ledgerKey('email', input.idempotencyKey)], subjectPrefix: '', params, contact: values, tagValues, from })
    if (out.duplicate) return { channel: 'email', status: 'sent', to, duplicate: true }
    const messageId = await recordTransactionalSend(db, { accountId, channel: 'email', providerId: out.providerId ?? null, recipient: to, templateId: template.id })
    return { channel: 'email', status: 'sent', ...(messageId ? { message_id: messageId } : {}), to }
  } catch (err) {
    if (err instanceof EmailDomainError) {
      if (err.code === 'limit') throw new TransactionalError('quota_exceeded', 'Your email allowance is used up', 402)
      if (err.code === 'not_ready') throw new TransactionalError('channel_not_ready', 'Connect an email domain and a mailbox first', 409)
      if (err.code === 'unavailable') throw new TransactionalError('unavailable', 'Email is not available right now', 503)
      if (err.code === 'provider') throw new TransactionalError('provider_error', 'The email service could not take the message. Nothing was charged.', 502)
    }
    throw err
  }
}

export async function sendTransactionalSms(db: SupabaseClient, accountId: string, input: { to: string; template: unknown; from?: string; contactId?: string; idempotencyKey?: string; contactValues?: Record<string, string> }): Promise<TransactionalResult> {
  const number = smsNumber(input.to)
  if (!number) throw new TransactionalError('bad_request', "'to' must be a phone number with its country code, like +2348012345678", 400)
  const { id, params: given } = readTemplate(input.template)
  const template = await getSmsTemplate(db, accountId, id)
  if (!template) throw new TransactionalError('template_not_found', 'SMS template not found', 404)
  if (template.category !== 'transactional') throw new TransactionalError('not_transactional', 'Only transactional templates can be sent through the API', 409)
  if (template.status !== 'ready') throw new TransactionalError('template_not_approved', 'This template is not ready to send yet', 409)
  const params = check(template.params ?? [], given)

  if (!(await smsAccess(db, accountId)).available) throw new TransactionalError('unavailable', 'SMS is not available for this workspace', 503)
  const rate = rateFor(await loadRates(db), number)
  if (!rate?.allowed) throw new TransactionalError('number_not_supported', 'We do not send texts to this country yet', 422)
  // The sender ID: the request's `from`, else the template's own, else the default; each only if it can send there.
  let sender: Awaited<ReturnType<typeof senderFor>>['sender']
  if (input.from?.trim()) {
    const found = await senderFor(db, input.from, rate.country)
    if (!found.sender) throw new TransactionalError('invalid_from', `'from' must be one of: ${found.options.map((o) => o.value).join(', ') || '(no sender ID for this country yet)'}`, 400)
    sender = found.sender
  } else {
    sender = preferSender(await listSmsSenders(db, rate.country), template.sender_id)
  }
  if (!sender) throw new TransactionalError('unavailable', 'No SMS sender ID is available yet', 503)
  const at = await platformAt(db)
  if (!at) throw new TransactionalError('unavailable', 'SMS is not available right now', 503)
  const gate = await sendGate(db, accountId)
  if (gate && gate.room === 0) throw new TransactionalError('unavailable', 'SMS sending is paused for a moment. Try again shortly.', 503)

  const body = input.contactValues ? applyContactValues(template.body, input.contactValues) : template.body
  const needs = usesContact('sms', body)
  const contact = await contactFor(db, accountId, { contactId: input.contactId, needs, channel: 'sms', to: number, alt: [number, number.slice(1)] })
  if (contact?.blocked_at) throw new TransactionalError('recipient_blocked', 'This contact is blocked', 422)
  const { tagValues, basic } = await valuesFor(db, accountId, contact, number, 'sms', [body])
  const text = fillVariables(fillTags(fillParams(body, params), tagValues), basic).trim()
  const { parts } = smsLength(text)
  const credits = parts * rate.credits_per_part

  // One slot per Idempotency-Key: a repeat is answered, not sent again.
  const reserved = await reserveOutbound(db, { accountId, channel: 'sms', conversationId: null, key: ledgerKey('sms', input.idempotencyKey) })
  if ('existing' in reserved) return { channel: 'sms', status: 'sent', to: number, parts, credits, duplicate: true }
  const slot = reserved.id
  const give = async (why: string) => updateOutbound(db, slot, { status: 'failed', last_error: why, payload: {} })

  const { data: got, error } = await db.rpc('claim_sms_credits', { p_account: accountId, p_n: credits })
  if (error) {
    await give(error.message)
    throw new TransactionalError('unavailable', 'Could not reserve SMS credits. Try again.', 503)
  }
  if (!got) {
    await give('no credits')
    throw new TransactionalError('no_sms_credits', 'You do not have enough SMS credits', 402)
  }
  const spent = got as { free: number; paid: number }
  const refund = () => db.rpc('release_sms_credits', { p_account: accountId, p_free: spent.free, p_paid: spent.paid })

  try {
    const [result] = await at.send({ message: text, senderId: sender.value, to: [number] })
    const verdict = result ? verdictFor(result.statusCode) : null
    if (!result || !verdict) {
      await updateOutbound(db, slot, { status: 'uncertain', payload: {} })
      return { channel: 'sms', status: 'unconfirmed', to: number, parts, credits }
    }
    if (verdict.kind === 'accepted') {
      await updateOutbound(db, slot, { status: 'sent', payload: {} })
      const messageId = await recordTransactionalSend(db, { accountId, channel: 'sms', providerId: result.messageId || null, recipient: number, templateId: template.id })
      return { channel: 'sms', status: 'sent', ...(messageId ? { message_id: messageId } : {}), to: number, parts, credits }
    }
    await refund()
    await give(verdict.reason)
    if (verdict.kind === 'rejected') throw new TransactionalError('rejected', verdict.reason, 422)
    throw new TransactionalError('provider_error', 'The SMS service could not take the message. You were not charged.', 502)
  } catch (err) {
    if (err instanceof TransactionalError) throw err
    const http = err instanceof AtError && err.status >= 400 && err.status < 600 ? err.status : 0
    if (http) {
      await refund()
      await give(`http ${http}`)
      throw new TransactionalError('provider_error', 'The SMS service could not take the message. You were not charged.', 502)
    }
    // No answer: it may have gone, so the credits stay taken and it is never sent a second time.
    await updateOutbound(db, slot, { status: 'uncertain', payload: {} })
    return { channel: 'sms', status: 'unconfirmed', to: number, parts, credits }
  }
}
