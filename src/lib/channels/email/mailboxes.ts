import type { SupabaseClient } from '@supabase/supabase-js'

import { SITE_URL } from '@/lib/seo'
import { encrypt } from '@/lib/whatsapp/encryption'

import { EmailDomainError, getEmailDomain } from './domains'
import { PostShibaError, type PostShibaClient, type PostShibaInbox } from './postshiba'

// Addresses that receive mail into the inbox. Service-role client, account id already authorised.

export interface EmailMailbox {
  id: string
  domain_id: string
  address: string
  host: string
  mx_target: string | null
  mx_status: string
}

/** Never includes the webhook secret. */
const COLUMNS = 'id, domain_id, address, host, mx_target, mx_status'
const LOCAL_PART = /^[a-z0-9]([a-z0-9._+-]{0,62}[a-z0-9])?$/
const LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/
export const MAX_MAILBOXES = 10
const DEFAULT_MX = 'inbound.postshiba.com'

export function cleanMailbox(localPart: unknown, subdomain: unknown, domain: string): { local_part: string; host: string } {
  const local = typeof localPart === 'string' ? localPart.trim().toLowerCase().replace(/@.*$/, '') : ''
  const sub = typeof subdomain === 'string' ? subdomain.trim().toLowerCase().replace(/\.$/, '') : ''
  if (!LOCAL_PART.test(local) || local.includes('..') || (sub && !sub.split('.').every((l) => LABEL.test(l)))) {
    throw new EmailDomainError('invalid', 400)
  }
  return { local_part: local, host: sub ? `${sub}.${domain}` : domain }
}

/** True when the host already delivers mail somewhere else (Google Workspace and the like). */
export async function hasOtherMail(host: string, fetchImpl: typeof fetch = fetch): Promise<boolean> {
  try {
    const res = await fetchImpl(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(host)}&type=MX`, {
      headers: { Accept: 'application/dns-json' },
      signal: AbortSignal.timeout(5_000),
    })
    const json = (await res.json()) as { Answer?: { type: number; data: string }[] }
    return (json.Answer ?? []).some((a) => a.type === 15 && !/postshiba\.com\.?$/i.test(a.data))
  } catch {
    // PostShiba makes the same check and refuses, so a lookup failure is not decisive.
    return false
  }
}

export async function listEmailMailboxes(db: SupabaseClient, accountId: string): Promise<EmailMailbox[]> {
  const { data, error } = await db.from('email_mailboxes').select(COLUMNS).eq('account_id', accountId).not('postshiba_inbox_id', 'is', null).order('created_at', { ascending: true })
  if (error) throw new Error(`Could not read the mailboxes: ${error.message}`)
  return (data ?? []) as EmailMailbox[]
}

async function getMailbox(db: SupabaseClient, accountId: string, id: string): Promise<EmailMailbox & { postshiba_inbox_id: string }> {
  const { data } = await db.from('email_mailboxes').select(`${COLUMNS}, postshiba_inbox_id`).eq('account_id', accountId).eq('id', id).maybeSingle()
  const row = data as (EmailMailbox & { postshiba_inbox_id: string | null }) | null
  if (!row?.postshiba_inbox_id) throw new EmailDomainError('not_found', 404)
  return row as EmailMailbox & { postshiba_inbox_id: string }
}

export async function addEmailMailbox(
  db: SupabaseClient,
  client: PostShibaClient,
  accountId: string,
  domainId: string,
  input: { localPart: unknown; subdomain?: unknown },
  lookup: typeof hasOtherMail = hasOtherMail,
): Promise<EmailMailbox> {
  const domain = await getEmailDomain(db, accountId, domainId)
  // Replies go out from this domain, so it has to be connected first.
  if (!domain.sending_allowed) throw new EmailDomainError('not_ready', 409)
  const { local_part, host } = cleanMailbox(input.localPart, input.subdomain, domain.domain)
  if (await lookup(host)) throw new EmailDomainError('has_mail', 409)
  const { count } = await db.from('email_mailboxes').select('id', { count: 'exact', head: true }).eq('account_id', accountId)
  if ((count ?? 0) >= MAX_MAILBOXES) throw new EmailDomainError('limit', 409)

  const id = crypto.randomUUID()
  const address = `${local_part}@${host}`
  const { error: claim } = await db.from('email_mailboxes').insert({ id, account_id: accountId, domain_id: domainId, local_part, host, address })
  if (claim) {
    if (claim.code === '23505') throw new EmailDomainError('sender_taken', 409)
    throw new Error(`Could not save the mailbox: ${claim.message}`)
  }
  let made: PostShibaInbox | null = null
  try {
    made = await client.createInbox({ local_part, host, webhook_url: `${SITE_URL}/api/channels/email/inbound/${id}` })
    if (!made.webhook_secret) throw new PostShibaError('no webhook secret in the answer', 502)
    const { error } = await db
      .from('email_mailboxes')
      .update({ postshiba_inbox_id: made.id, webhook_secret: encrypt(made.webhook_secret), mx_target: made.mx_target ?? DEFAULT_MX, mx_status: made.mx_status ?? 'pending' })
      .eq('id', id)
    if (error) throw new Error(`Could not save the mailbox: ${error.message}`)
  } catch (err) {
    if (made?.id) await client.deleteInbox(made.id).catch(() => undefined)
    await db.from('email_mailboxes').delete().eq('id', id)
    if (!(err instanceof PostShibaError)) throw err
    console.error('[email-mailbox] create failed:', err.status, err.message)
    throw new EmailDomainError(err.status === 422 ? 'has_mail' : 'provider', err.status === 422 ? 409 : 502)
  }
  return getMailbox(db, accountId, id).then(({ postshiba_inbox_id: _, ...m }) => m)
}

export async function verifyEmailMailbox(db: SupabaseClient, client: PostShibaClient, accountId: string, id: string): Promise<EmailMailbox> {
  const { postshiba_inbox_id, ...mailbox } = await getMailbox(db, accountId, id)
  let latest: PostShibaInbox
  try {
    latest = await client.verifyInbox(postshiba_inbox_id)
  } catch (err) {
    if (!(err instanceof PostShibaError)) throw err
    console.error('[email-mailbox] verify failed:', err.status, err.message)
    throw new EmailDomainError('provider', 502)
  }
  const mx_status = latest.mx_status ?? mailbox.mx_status
  await db.from('email_mailboxes').update({ mx_status }).eq('id', id).eq('account_id', accountId)
  return { ...mailbox, mx_status }
}

export async function removeEmailMailbox(db: SupabaseClient, client: PostShibaClient, accountId: string, id: string): Promise<void> {
  const mailbox = await getMailbox(db, accountId, id)
  try {
    await client.deleteInbox(mailbox.postshiba_inbox_id)
  } catch (err) {
    if (!(err instanceof PostShibaError)) throw err
    if (err.status !== 404) {
      console.error('[email-mailbox] delete failed:', err.status, err.message)
      throw new EmailDomainError('provider', 502)
    }
  }
  const { error } = await db.from('email_mailboxes').delete().eq('id', id).eq('account_id', accountId)
  if (error) throw new Error(`Could not remove the mailbox: ${error.message}`)
}
