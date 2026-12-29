import type { SupabaseClient } from '@supabase/supabase-js'

import { contactTagsIn } from './contact-values'
import { EmailDomainError } from '@/lib/channels/email/domains'

import { blocksToHtml, normalizeDoc, type BlocksDoc } from './blocks'
import { htmlToText, MAX_HTML_BYTES, sanitizeEmailHtml, textToHtml } from './html'
import { checkTemplate, type Verdict } from './safety'

// Email templates of a workspace. Service-role client, account id already authorised.

export type EmailEditor = 'simple' | 'html' | 'blocks'

export { categoryOf, TEMPLATE_CATEGORIES, type TemplateCategory } from './categories'
import { categoryOf, type TemplateCategory } from './categories'
import { cleanParams, type TemplateParam } from './params'

export interface EmailTemplateSummary {
  id: string
  name: string
  subject: string
  status: Verdict
  issues: string[]
  review_note: string | null
  editor: EmailEditor
  category: TemplateCategory
  /** The first words of the message, in the list only. */
  preview?: string
  updated_at: string
}

export interface EmailTemplate extends EmailTemplateSummary {
  /** The plain-text part, derived from the html. */
  body: string
  html: string
  blocks: unknown
  preview_text: string
  mailbox_id: string | null
  email_sender_id: string | null
  sender_name: string | null
  params: TemplateParam[]
}

const SUMMARY_COLUMNS = 'id, name, subject, status, issues, review_note, editor, category, preview, updated_at, mailbox_id, email_sender_id'
const COLUMNS = `${SUMMARY_COLUMNS}, body, html, blocks, preview_text, sender_name, params`
export const MAX_TEMPLATES = 100

export interface EmailTemplateInput {
  name?: unknown
  subject?: unknown
  /** Plain text, for templates typed without the editors. Ignored when `html` is given. */
  body?: unknown
  html?: unknown
  editor?: unknown
  blocks?: unknown
  preview_text?: unknown
  mailbox_id?: unknown
  email_sender_id?: unknown
  sender_name?: unknown
  category?: unknown
  params?: unknown
}

const line = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/[\r\n\t\u0000]+/g, ' ').trim().slice(0, max) : '')
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** What is stored and what the safety check reads. Throws 'invalid' for anything unusable. */
export function prepare(input: EmailTemplateInput) {
  const name = line(input.name, 80)
  const subject = line(input.subject, 200)
  const editor: EmailEditor = input.editor === 'html' || input.editor === 'blocks' ? input.editor : 'simple'
  let html = ''
  let links: string[] = []
  let body = ''
  let blocks: BlocksDoc | null = null
  // The block editor's html is always written here from its blocks, never taken from the client.
  let source = typeof input.html === 'string' ? input.html : ''
  if (editor === 'blocks') {
    blocks = normalizeDoc(input.blocks)
    if (!blocks) throw new EmailDomainError('invalid', 400)
    source = blocksToHtml(blocks)
  }
  if (source.trim()) {
    if (new TextEncoder().encode(source).length > MAX_HTML_BYTES) throw new EmailDomainError('invalid', 400)
    const clean = sanitizeEmailHtml(source)
    html = clean.html
    links = clean.links
    body = htmlToText(html)
  } else if (typeof input.body === 'string') {
    body = input.body.replace(/\r\n/g, '\n').replace(/\u0000/g, '').trim()
    if (body.length > 10_000) throw new EmailDomainError('invalid', 400)
    html = textToHtml(body)
  }
  if (!name || !subject || !body) throw new EmailDomainError('invalid', 400)
  const mailbox = typeof input.mailbox_id === 'string' && input.mailbox_id ? input.mailbox_id : null
  if (mailbox && !UUID.test(mailbox)) throw new EmailDomainError('invalid', 400)
  const sender = typeof input.email_sender_id === 'string' && input.email_sender_id ? input.email_sender_id : null
  if (sender && !UUID.test(sender)) throw new EmailDomainError('invalid', 400)
  return {
    fields: {
      name,
      subject,
      body,
      // The list shows this instead of downloading every body.
      preview: body.replace(/\s+/g, ' ').trim().slice(0, 160),
      html,
      editor,
      blocks,
      preview_text: line(input.preview_text, 200),
      mailbox_id: mailbox,
      email_sender_id: sender,
      sender_name: line(input.sender_name, 80) || null,
      // Left out when not sent, so an older client saving a template does not reset it.
      ...(categoryOf(input.category) ? { category: categoryOf(input.category) } : {}),
      ...(input.params !== undefined ? { params: cleanParams(input.params) } : {}),
    },
    /** Text plus the links, so a bad link is judged like bad wording. */
    checked: links.length ? `${body}\n\n${links.join('\n')}` : body,
  }
}

export async function listEmailTemplates(db: SupabaseClient, accountId: string): Promise<EmailTemplateSummary[]> {
  const { data, error } = await db.from('email_templates').select(SUMMARY_COLUMNS).eq('account_id', accountId).order('updated_at', { ascending: false })
  if (error) throw new Error(`Could not read the templates: ${error.message}`)
  return (data ?? []) as EmailTemplateSummary[]
}

/** The ready templates with what a form's welcome picker shows and maps, in one read. The html stays on the server. */
export async function listWelcomeEmailTemplates(db: SupabaseClient, accountId: string) {
  const { data, error } = await db.from('email_templates').select('id, name, category, status, subject, preview_text, body, html, params')
    .eq('account_id', accountId).eq('status', 'ready').order('updated_at', { ascending: false })
  if (error) throw new Error(`Could not read the templates: ${error.message}`)
  return ((data ?? []) as Pick<EmailTemplate, 'id' | 'name' | 'category' | 'status' | 'subject' | 'preview_text' | 'body' | 'html' | 'params'>[]).map(({ html, preview_text, ...t }) => ({
    ...t,
    contactTags: contactTagsIn(t.subject, preview_text ?? '', t.body, html),
  }))
}

export async function getEmailTemplate(db: SupabaseClient, accountId: string, id: string): Promise<EmailTemplate | null> {
  const { data, error } = await db.from('email_templates').select(COLUMNS).eq('account_id', accountId).eq('id', id).maybeSingle()
  if (error) throw new Error(`Could not read the template: ${error.message}`)
  return (data as EmailTemplate | null) ?? null
}

/** Creates or changes a template. Every save is checked again, and drops an earlier approval. */
export async function saveEmailTemplate(
  db: SupabaseClient,
  accountId: string,
  id: string | null,
  input: EmailTemplateInput,
  check: typeof checkTemplate = checkTemplate,
): Promise<EmailTemplate> {
  const { fields, checked } = prepare(input)
  if (!id) {
    const { count } = await db.from('email_templates').select('id', { count: 'exact', head: true }).eq('account_id', accountId)
    if ((count ?? 0) >= MAX_TEMPLATES) throw new EmailDomainError('limit', 409)
  }
  if (fields.mailbox_id) {
    const { data } = await db.from('email_mailboxes').select('id').eq('id', fields.mailbox_id).eq('account_id', accountId).maybeSingle()
    if (!data) throw new EmailDomainError('invalid', 400)
  }
  if (fields.email_sender_id) {
    const { data } = await db.from('email_senders').select('id').eq('id', fields.email_sender_id).eq('account_id', accountId).maybeSingle()
    if (!data) throw new EmailDomainError('invalid', 400)
  }
  const { verdict, issues } = await check(db, accountId, fields.subject, checked)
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

/** A copy named "<name> (copy)", checked again like any save. */
export async function duplicateEmailTemplate(db: SupabaseClient, accountId: string, id: string, check: typeof checkTemplate = checkTemplate): Promise<EmailTemplate> {
  const source = await getEmailTemplate(db, accountId, id)
  if (!source) throw new EmailDomainError('not_found', 404)
  for (let n = 1; n <= 20; n++) {
    const suffix = n === 1 ? ' (copy)' : ` (copy ${n})`
    try {
      return await saveEmailTemplate(db, accountId, null, { ...source, name: `${source.name.slice(0, 80 - suffix.length)}${suffix}` }, check)
    } catch (err) {
      if (!(err instanceof EmailDomainError && err.code === 'taken')) throw err
    }
  }
  throw new EmailDomainError('taken', 409)
}

export async function removeEmailTemplate(db: SupabaseClient, accountId: string, id: string): Promise<void> {
  const { error } = await db.from('email_templates').delete().eq('account_id', accountId).eq('id', id)
  if (error) throw new Error(`Could not remove the template: ${error.message}`)
}
