import type { SupabaseClient } from '@supabase/supabase-js'

import { EmailDomainError, getEmailDomain } from './domains'

// "Name <local@domain>" addresses on a workspace's connected domains.

export interface EmailSender {
  id: string
  domain_id: string
  local_part: string
  name: string
}

const COLUMNS = 'id, domain_id, local_part, name'
const LOCAL_PART = /^[a-z0-9]([a-z0-9._+-]{0,62}[a-z0-9])?$/
/** Characters that would let a name break out of a From header. */
const UNSAFE_NAME = /[\p{Cc}<>"]/u

/** Accepts "Support" or "support@x.com" for the address; the domain is chosen separately. */
export function cleanSender(localPart: unknown, name: unknown): { local_part: string; name: string } {
  const local = typeof localPart === 'string' ? localPart.trim().toLowerCase().replace(/@.*$/, '') : ''
  const display = typeof name === 'string' ? name.trim() : ''
  if (!LOCAL_PART.test(local) || local.includes('..') || !display || display.length > 80 || UNSAFE_NAME.test(display)) {
    throw new EmailDomainError('invalid', 400)
  }
  return { local_part: local, name: display }
}

export async function listEmailSenders(db: SupabaseClient, accountId: string): Promise<EmailSender[]> {
  const { data, error } = await db.from('email_senders').select(COLUMNS).eq('account_id', accountId).order('created_at', { ascending: true })
  if (error) throw new Error(`Could not read the email senders: ${error.message}`)
  return (data ?? []) as EmailSender[]
}

export async function addEmailSender(db: SupabaseClient, accountId: string, domainId: string, input: { localPart: unknown; name: unknown }): Promise<EmailSender> {
  const sender = cleanSender(input.localPart, input.name)
  // Also proves the domain belongs to this workspace.
  const domain = await getEmailDomain(db, accountId, domainId)
  if (!domain.sending_allowed) throw new EmailDomainError('not_ready', 409)
  const { data, error } = await db
    .from('email_senders')
    .insert({ account_id: accountId, domain_id: domainId, ...sender })
    .select(COLUMNS)
    .single()
  if (error) {
    if (error.code === '23505') throw new EmailDomainError('sender_taken', 409)
    throw new Error(`Could not save the sender: ${error.message}`)
  }
  return data as EmailSender
}

export async function updateEmailSender(db: SupabaseClient, accountId: string, id: string, domainId: string, input: { localPart: unknown; name: unknown }): Promise<EmailSender> {
  const sender = cleanSender(input.localPart, input.name)
  const domain = await getEmailDomain(db, accountId, domainId)
  if (!domain.sending_allowed) throw new EmailDomainError('not_ready', 409)
  const { data, error } = await db
    .from('email_senders')
    .update({ domain_id: domainId, ...sender })
    .eq('id', id)
    .eq('account_id', accountId)
    .select(COLUMNS)
    .maybeSingle()
  if (error) {
    if (error.code === '23505') throw new EmailDomainError('sender_taken', 409)
    throw new Error(`Could not save the sender: ${error.message}`)
  }
  if (!data) throw new EmailDomainError('not_found', 404)
  return data as EmailSender
}

export async function removeEmailSender(db: SupabaseClient, accountId: string, id: string): Promise<void> {
  const { error } = await db.from('email_senders').delete().eq('id', id).eq('account_id', accountId)
  if (error) throw new Error(`Could not remove the sender: ${error.message}`)
}
