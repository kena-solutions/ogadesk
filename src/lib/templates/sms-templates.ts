import type { SupabaseClient } from '@supabase/supabase-js'

import { smsLength } from '@/lib/channels/sms/segments'

import { categoryOf, type TemplateCategory } from './categories'
import { cleanParams, type TemplateParam } from './params'
import { checkTemplate, type Verdict } from './safety'

// SMS templates of a workspace. Service-role client, account id already authorised.

export interface SmsTemplate {
  id: string
  name: string
  body: string
  status: Verdict
  issues: string[]
  review_note: string | null
  category: TemplateCategory
  params: TemplateParam[]
  /** The sender ID chosen for this template; null = the default one. */
  sender_id?: string | null
  updated_at: string
}

export class SmsTemplateError extends Error {
  constructor(readonly code: 'invalid' | 'limit' | 'taken' | 'not_found', readonly status: number) {
    super(code)
    this.name = 'SmsTemplateError'
  }
}

const COLUMNS = 'id, name, body, status, issues, review_note, category, params, sender_id, updated_at'
export const MAX_SMS_TEMPLATES = 100
/** Ten parts is already a long text; more is almost always a mistake. */
export const MAX_SMS_PARTS = 10

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

type Input = { name?: unknown; body?: unknown; category?: unknown; params?: unknown; senderId?: unknown }

function clean(input: Input): { name: string; body: string; category?: TemplateCategory; params?: TemplateParam[]; sender_id?: string | null } {
  const name = typeof input.name === 'string' ? input.name.replace(/[\r\n\t\u0000]+/g, ' ').trim().slice(0, 80) : ''
  const body = typeof input.body === 'string' ? input.body.replace(/\r\n?/g, '\n').replace(/\u0000/g, '').trim() : ''
  if (!name || !body || body.length > 1600 || smsLength(body).parts > MAX_SMS_PARTS) throw new SmsTemplateError('invalid', 400)
  const category = categoryOf(input.category)
  const sender = input.senderId
  if (sender !== undefined && sender !== null && sender !== '' && !(typeof sender === 'string' && UUID.test(sender))) throw new SmsTemplateError('invalid', 400)
  // Left out when not sent, so an older client saving a template does not wipe them.
  return { name, body, ...(category ? { category } : {}), ...(input.params !== undefined ? { params: cleanParams(input.params) } : {}), ...(sender !== undefined ? { sender_id: (sender as string) || null } : {}) }
}

export async function listSmsTemplates(db: SupabaseClient, accountId: string): Promise<SmsTemplate[]> {
  const { data, error } = await db.from('sms_templates').select(COLUMNS).eq('account_id', accountId).order('updated_at', { ascending: false })
  if (error) throw new Error(`Could not read the templates: ${error.message}`)
  return (data ?? []) as SmsTemplate[]
}

export async function getSmsTemplate(db: SupabaseClient, accountId: string, id: string): Promise<SmsTemplate | null> {
  const { data, error } = await db.from('sms_templates').select(COLUMNS).eq('account_id', accountId).eq('id', id).maybeSingle()
  if (error) throw new Error(`Could not read the template: ${error.message}`)
  return (data as SmsTemplate | null) ?? null
}

function saveError(error: { code?: string; message: string }): Error {
  if (error.code === '23505') return new SmsTemplateError('taken', 409)
  // The chosen sender ID has been removed.
  if (error.code === '23503') return new SmsTemplateError('invalid', 400)
  return new Error(`Could not save the template: ${error.message}`)
}

function sameText(current: SmsTemplate, next: ReturnType<typeof clean>): boolean {
  return current.name === next.name && current.body === next.body
    && (next.category === undefined || next.category === current.category)
    && (next.params === undefined || JSON.stringify(next.params) === JSON.stringify(cleanParams(current.params ?? [])))
}

/** Creates or changes a template. Every save is checked again, and drops an earlier approval. */
export async function saveSmsTemplate(
  db: SupabaseClient,
  accountId: string,
  id: string | null,
  input: Input,
  check: typeof checkTemplate = checkTemplate,
): Promise<SmsTemplate> {
  const fields = clean(input)
  if (!id) {
    const { count } = await db.from('sms_templates').select('id', { count: 'exact', head: true }).eq('account_id', accountId)
    if ((count ?? 0) >= MAX_SMS_TEMPLATES) throw new SmsTemplateError('limit', 409)
  } else if (fields.sender_id !== undefined) {
    // Only the sender changed: nothing to check again, and an approval stays.
    const current = await getSmsTemplate(db, accountId, id)
    if (current && sameText(current, fields)) {
      const { data, error } = await db.from('sms_templates').update({ sender_id: fields.sender_id }).eq('account_id', accountId).eq('id', id).select(COLUMNS).maybeSingle()
      if (error) throw saveError(error)
      if (!data) throw new SmsTemplateError('not_found', 404)
      return data as SmsTemplate
    }
  }
  const { verdict, issues } = await check(db, accountId, '', fields.body, undefined, 'sms')
  const row = { ...fields, status: verdict, issues, review_note: null, reviewed_by: null, reviewed_at: null, updated_at: new Date().toISOString() }
  const query = id
    ? db.from('sms_templates').update(row).eq('account_id', accountId).eq('id', id)
    : db.from('sms_templates').insert({ ...row, account_id: accountId })
  const { data, error } = await query.select(COLUMNS).maybeSingle()
  if (error) throw saveError(error)
  if (!data) throw new SmsTemplateError('not_found', 404)
  return data as SmsTemplate
}

export async function removeSmsTemplate(db: SupabaseClient, accountId: string, id: string): Promise<void> {
  const { error } = await db.from('sms_templates').delete().eq('account_id', accountId).eq('id', id)
  if (error) throw new Error(`Could not remove the template: ${error.message}`)
}

/** A copy under a free name ("Name copy", "Name copy 2" ...), checked again like any save. */
export async function duplicateSmsTemplate(db: SupabaseClient, accountId: string, id: string): Promise<SmsTemplate> {
  const source = await getSmsTemplate(db, accountId, id)
  if (!source) throw new SmsTemplateError('not_found', 404)
  const { data } = await db.from('sms_templates').select('name').eq('account_id', accountId).like('name', `${source.name.slice(0, 60)}%`)
  const taken = new Set(((data ?? []) as { name: string }[]).map((r) => r.name))
  let name = `${source.name.slice(0, 70)} copy`
  for (let n = 2; taken.has(name); n += 1) name = `${source.name.slice(0, 66)} copy ${n}`
  return saveSmsTemplate(db, accountId, null, { name, body: source.body, category: source.category, params: source.params, senderId: source.sender_id })
}
