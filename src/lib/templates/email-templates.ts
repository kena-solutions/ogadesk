import type { SupabaseClient } from '@supabase/supabase-js'

import { EmailDomainError } from '@/lib/channels/email/domains'

import { checkTemplate, type Verdict } from './safety'

// Email templates of a workspace. Service-role client, account id already authorised.

export interface EmailTemplate {
  id: string
  name: string
  subject: string
  body: string
  status: Verdict
  issues: string[]
  review_note: string | null
}

const COLUMNS = 'id, name, subject, body, status, issues, review_note'
export const MAX_TEMPLATES = 100

function clean(input: { name?: unknown; subject?: unknown; body?: unknown }): { name: string; subject: string; body: string } {
  const line = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/[\r\n\t\u0000]+/g, ' ').trim().slice(0, max) : '')
  const name = line(input.name, 80)
  const subject = line(input.subject, 200)
  const body = typeof input.body === 'string' ? input.body.replace(/\r\n/g, '\n').replace(/\u0000/g, '').trim() : ''
  if (!name || !subject || !body || body.length > 10_000) throw new EmailDomainError('invalid', 400)
  return { name, subject, body }
}

export async function listEmailTemplates(db: SupabaseClient, accountId: string): Promise<EmailTemplate[]> {
  const { data, error } = await db.from('email_templates').select(COLUMNS).eq('account_id', accountId).order('name', { ascending: true })
  if (error) throw new Error(`Could not read the templates: ${error.message}`)
  return (data ?? []) as EmailTemplate[]
}

/** Creates or changes a template. Every save is checked again, and drops an earlier approval. */
export async function saveEmailTemplate(
  db: SupabaseClient,
  accountId: string,
  id: string | null,
  input: { name?: unknown; subject?: unknown; body?: unknown },
  check: typeof checkTemplate = checkTemplate,
): Promise<EmailTemplate> {
  const fields = clean(input)
  if (!id) {
    const { count } = await db.from('email_templates').select('id', { count: 'exact', head: true }).eq('account_id', accountId)
    if ((count ?? 0) >= MAX_TEMPLATES) throw new EmailDomainError('limit', 409)
  }
  const { verdict, issues } = await check(db, accountId, fields.subject, fields.body)
  const row = { ...fields, status: verdict, issues, review_note: null, reviewed_by: null, reviewed_at: null, updated_at: new Date().toISOString() }
  const query = id
    ? db.from('email_templates').update(row).eq('account_id', accountId).eq('id', id)
    : db.from('email_templates').insert({ ...row, account_id: accountId })
  const { data, error } = await query.select(COLUMNS).maybeSingle()
  if (error) {
    if (error.code === '23505') throw new EmailDomainError('taken', 409)
    throw new Error(`Could not save the template: ${error.message}`)
  }
  if (!data) throw new EmailDomainError('not_found', 404)
  return data as EmailTemplate
}

export async function removeEmailTemplate(db: SupabaseClient, accountId: string, id: string): Promise<void> {
  const { error } = await db.from('email_templates').delete().eq('account_id', accountId).eq('id', id)
  if (error) throw new Error(`Could not remove the template: ${error.message}`)
}
