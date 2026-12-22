import type { SupabaseClient } from '@supabase/supabase-js'

import { queueEmailMailboxReadyEmails } from '@/lib/email/queue'
import { SITE_URL } from '@/lib/seo'
import { encrypt } from '@/lib/whatsapp/encryption'

import { EmailDomainError, getEmailDomain } from './domains'
import { emailLimit, reached } from './limits'
import { PostShibaError, type DnsRecord, type PostShibaClient, type PostShibaInbox } from './postshiba'

// Addresses that receive mail into the inbox. Service-role client, account id already authorised.

export interface EmailMailbox {
  id: string
  domain_id: string
  address: string
  host: string
  mx_target: string | null
  mx_status: string
  /** The one MX record to add, shaped like a domain's records so both use the same table. */
  dns_records: DnsRecord[]
  /** Where a copy of each email goes, once that address has confirmed. */
  forward_to: string | null
  forward_confirmed: boolean
}

type Row = Omit<EmailMailbox, 'dns_records' | 'forward_confirmed'> & { forward_confirmed_at: string | null }

const shape = ({ forward_confirmed_at, ...row }: Row): EmailMailbox => ({
  ...row,
  forward_confirmed: Boolean(forward_confirmed_at && row.forward_to),
  dns_records: [{ type: 'MX', name: row.host, value: row.mx_target ?? DEFAULT_MX, priority: 10 }],
})

/** Never includes the webhook secret or the forwarding token. */
const COLUMNS = 'id, domain_id, address, host, mx_target, mx_status, forward_to, forward_confirmed_at'
const isLive = (status: string) => status === 'verified' || status === 'not_required'
const LOCAL_PART = /^[a-z0-9]([a-z0-9._+-]{0,62}[a-z0-9])?$/
const LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/
/** The plan sets the number; this is the cap until it does. */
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

/** True when the host's MX already points at PostShiba, i.e. the customer has added the record. */
export async function mxIsOurs(host: string, fetchImpl: typeof fetch = fetch): Promise<boolean> {
  try {
    const res = await fetchImpl(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(host)}&type=MX`, {
      headers: { Accept: 'application/dns-json' },
      signal: AbortSignal.timeout(5_000),
    })
    const json = (await res.json()) as { Answer?: { type: number; data: string }[] }
    return (json.Answer ?? []).some((a) => a.type === 15 && /postshiba\.com\.?$/i.test(a.data))
  } catch {
    // A failed lookup must not keep a mailbox from being checked.
    return true
  }
}

export async function listEmailMailboxes(db: SupabaseClient, accountId: string): Promise<EmailMailbox[]> {
  const { data, error } = await db.from('email_mailboxes').select(COLUMNS).eq('account_id', accountId).not('postshiba_inbox_id', 'is', null).order('created_at', { ascending: true })
  if (error) throw new Error(`Could not read the mailboxes: ${error.message}`)
  return ((data ?? []) as Row[]).map(shape)
}

type Stored = Row & { postshiba_inbox_id: string; verified_at: string | null; updated_at: string }

async function getMailbox(db: SupabaseClient, accountId: string, id: string): Promise<Stored> {
  const { data } = await db.from('email_mailboxes').select(`${COLUMNS}, postshiba_inbox_id, verified_at, updated_at`).eq('account_id', accountId).eq('id', id).maybeSingle()
  const row = data as (Omit<Stored, 'postshiba_inbox_id'> & { postshiba_inbox_id: string | null }) | null
  if (!row?.postshiba_inbox_id) throw new EmailDomainError('not_found', 404)
  return row as Stored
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
  if (reached(count ?? 0, await emailLimit(db, accountId, 'email_mailboxes', MAX_MAILBOXES))) throw new EmailDomainError('limit', 409)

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
  return getMailbox(db, accountId, id).then(toMailbox)
}

const toMailbox = ({ postshiba_inbox_id: _inbox, verified_at: _verified, updated_at: _updated, ...row }: Stored): EmailMailbox => shape(row)

/**
 * Ask PostShiba whether the MX record is in place. `auto` (the page and the cron) first looks in DNS
 * itself and waits for the record, because PostShiba allows few checks an hour.
 */
export async function verifyEmailMailbox(db: SupabaseClient, client: PostShibaClient, accountId: string, id: string, auto = false): Promise<EmailMailbox> {
  const stored = await getMailbox(db, accountId, id)
  if (auto) {
    const recent = Date.now() - new Date(stored.updated_at).getTime() < 60_000
    if (isLive(stored.mx_status) || recent || !(await mxIsOurs(stored.host))) return toMailbox(stored)
  }
  let latest: PostShibaInbox
  try {
    latest = await client.verifyInbox(stored.postshiba_inbox_id)
  } catch (err) {
    if (!(err instanceof PostShibaError)) throw err
    console.error('[email-mailbox] verify failed:', err.status, err.message)
    throw new EmailDomainError('provider', 502)
  }
  const mx_status = latest.mx_status ?? stored.mx_status
  const justConnected = isLive(mx_status) && !stored.verified_at
  await db
    .from('email_mailboxes')
    .update({ mx_status, updated_at: new Date().toISOString(), ...(justConnected ? { verified_at: new Date().toISOString() } : {}) })
    .eq('id', id)
    .eq('account_id', accountId)
  // Tell the workspace once; a failed email never fails the check.
  if (justConnected) await queueEmailMailboxReadyEmails(db, accountId, stored.address).catch((e) => console.error('[email-mailbox] notice failed:', e))
  return toMailbox({ ...stored, mx_status })
}

/** Mailboxes added in the last two weeks and still waiting on their MX record, least recently looked at first. */
export async function checkPendingMailboxes(db: SupabaseClient, client: PostShibaClient, limit = 30): Promise<number> {
  const { data, error } = await db
    .from('email_mailboxes')
    .select('id, account_id')
    .is('verified_at', null)
    .not('postshiba_inbox_id', 'is', null)
    .gt('created_at', new Date(Date.now() - 14 * 24 * 60 * 60_000).toISOString())
    .order('updated_at', { ascending: true })
    .limit(limit)
  if (error) throw new Error(`Could not list pending mailboxes: ${error.message}`)
  let checked = 0
  for (const { id, account_id } of (data ?? []) as { id: string; account_id: string }[]) {
    try {
      await verifyEmailMailbox(db, client, account_id, id, true)
      checked += 1
    } catch (e) {
      console.error('[email-mailbox] check failed for', id, e instanceof Error ? e.message : e)
    }
    await db.from('email_mailboxes').update({ updated_at: new Date().toISOString() }).eq('id', id)
  }
  return checked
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
