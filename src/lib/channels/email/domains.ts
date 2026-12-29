import type { SupabaseClient } from '@supabase/supabase-js'

import { queueEmailDomainReadyEmails } from '@/lib/email/queue'

import { emailLimit, reached } from './limits'
import { baseDomain, recordsPublished } from './zone'
import { dnsRecords, PostShibaError, type DnsRecord, type PostShibaClient, type PostShibaDomain } from './postshiba'

// A workspace's sending domains. Every function takes the service-role client
// and an account id the caller has already authorised.

/** Each one is a real domain at the provider, so a workspace cannot pile them up. The plan sets the number; this is the cap until it does. */
export const MAX_DOMAINS = 5

export interface EmailDomain {
  id: string
  domain: string
  dkim_status: string
  return_path_status: string
  dmarc_status: string
  sending_allowed: boolean
  suspended: boolean
  suspended_reason: string | null
  last_verification_error: string | null
  dns_records: DnsRecord[]
}

const COLUMNS = 'id, domain, dkim_status, return_path_status, dmarc_status, sending_allowed, suspended, suspended_reason, last_verification_error, dns_records'

export class EmailDomainError extends Error {
  constructor(
    readonly code: 'invalid' | 'reserved' | 'taken' | 'limit' | 'not_ready' | 'sender_taken' | 'has_mail' | 'unavailable' | 'not_found' | 'provider' | 'no_recipients' | 'no_mailbox' | 'blocked' | 'unreachable' | 'too_large',
    readonly status: number,
  ) {
    super(code)
    this.name = 'EmailDomainError'
  }
}

const HOSTNAME = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/
/** Ours and the provider's: a workspace must not send as these. */
const RESERVED = ['ogadesk.com', 'postshiba.com']

/** Accepts what people paste ("https://Mail.Example.com/", "me@example.com") and returns the bare hostname. */
export function cleanDomain(input: unknown): string {
  if (typeof input !== 'string') throw new EmailDomainError('invalid', 400)
  const host = input.trim().toLowerCase().replace(/^[a-z]+:\/\//, '').replace(/^.*@/, '').split('/')[0]!.replace(/\.$/, '')
  if (!HOSTNAME.test(host)) throw new EmailDomainError('invalid', 400)
  if (RESERVED.some((r) => host === r || host.endsWith(`.${r}`))) throw new EmailDomainError('reserved', 400)
  return host
}

function fields(d: PostShibaDomain) {
  return {
    dkim_status: d.dkim_status ?? 'pending',
    return_path_status: d.return_path_status ?? 'pending',
    dmarc_status: d.dmarc_status ?? 'pending',
    sending_allowed: d.sending_allowed === true,
    suspended: d.suspended === true || d.operator_held === true,
    suspended_reason: d.suspended_reason ?? null,
    last_verification_error: d.last_verification_error ?? null,
    updated_at: new Date().toISOString(),
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** An id from a request: anything that is not one of ours is simply not found. */
export function rowId(input: unknown): string {
  if (typeof input !== 'string' || !UUID.test(input)) throw new EmailDomainError('not_found', 404)
  return input
}

export async function listEmailDomains(db: SupabaseClient, accountId: string): Promise<EmailDomain[]> {
  const { data, error } = await db
    .from('email_sending_domains')
    .select(COLUMNS)
    .eq('account_id', accountId)
    .not('postshiba_domain_id', 'is', null)
    .order('created_at', { ascending: true })
  if (error) throw new Error(`Could not read the email domains: ${error.message}`)
  return (data ?? []) as EmailDomain[]
}

export async function getEmailDomain(db: SupabaseClient, accountId: string, id: string): Promise<EmailDomain> {
  const { data, error } = await db.from('email_sending_domains').select(COLUMNS).eq('account_id', accountId).eq('id', id).maybeSingle()
  if (error) throw new Error(`Could not read the email domain: ${error.message}`)
  if (!data) throw new EmailDomainError('not_found', 404)
  return data as EmailDomain
}

/** The workspace's PostShiba tenant, made on first use. Safe to repeat: the slug is fixed per workspace. */
async function ensureTenant(db: SupabaseClient, client: PostShibaClient, accountId: string): Promise<string> {
  const { data } = await db.from('email_tenants').select('postshiba_tenant_id').eq('account_id', accountId).maybeSingle()
  const known = (data as { postshiba_tenant_id?: string } | null)?.postshiba_tenant_id
  if (known) return known
  const slug = `ws-${accountId.replace(/-/g, '')}`
  let id: string
  try {
    id = await client.createTenant(slug, slug)
  } catch (err) {
    // A slug already in use means an earlier try made it but we never saved it.
    if (!(err instanceof PostShibaError && err.status === 422)) throw err
    const found = await client.findTenant(slug)
    // Still refused and not in the list: the slug of a removed tenant may stay reserved, so take a new one.
    id = found ?? (await client.createTenant(`${slug}-${Date.now().toString(36)}`, `${slug}-${Date.now().toString(36)}`))
  }
  const { error } = await db.from('email_tenants').upsert({ account_id: accountId, postshiba_tenant_id: id })
  if (error) throw new Error(`Could not save the email tenant: ${error.message}`)
  return id
}

export async function addEmailDomain(db: SupabaseClient, client: PostShibaClient, accountId: string, input: unknown): Promise<EmailDomain> {
  const domain = cleanDomain(input)
  // Claims left by a request that died half way.
  await db.from('email_sending_domains').delete().eq('account_id', accountId).is('postshiba_domain_id', null).lt('created_at', new Date(Date.now() - 5 * 60_000).toISOString())
  const { count } = await db.from('email_sending_domains').select('id', { count: 'exact', head: true }).eq('account_id', accountId)
  if (reached(count ?? 0, await emailLimit(db, accountId, 'email_domains', MAX_DOMAINS))) throw new EmailDomainError('limit', 409)
  // A claim row first: the unique domain stops a double click or a second workspace before anything is made.
  const { data: claimed, error: claim } = await db.from('email_sending_domains').insert({ account_id: accountId, domain }).select('id').single()
  if (claim) {
    if (claim.code !== '23505') throw new Error(`Could not save the email domain: ${claim.message}`)
    throw new EmailDomainError('taken', 409)
  }
  const id = (claimed as { id: string }).id
  try {
    const made = await client.createDomain(domain, await ensureTenant(db, client, accountId))
    const { error } = await db
      .from('email_sending_domains')
      .update({ ...fields(made), postshiba_domain_id: made.id, dns_records: dnsRecords(made) })
      .eq('id', id)
    if (error) throw new Error(`Could not save the email domain: ${error.message}`)
  } catch (err) {
    await db.from('email_sending_domains').delete().eq('id', id).is('postshiba_domain_id', null)
    if (err instanceof PostShibaError) {
      console.error('[email-domain] create failed:', err.status, err.message)
      throw new EmailDomainError(err.status === 422 ? 'taken' : 'provider', err.status === 422 ? 409 : 502)
    }
    throw err
  }
  return getEmailDomain(db, accountId, id)
}

async function providerId(db: SupabaseClient, accountId: string, id: string): Promise<{ providerId: string; verified_at: string | null }> {
  const { data } = await db.from('email_sending_domains').select('postshiba_domain_id, verified_at').eq('account_id', accountId).eq('id', id).maybeSingle()
  const row = data as { postshiba_domain_id: string | null; verified_at: string | null } | null
  if (!row?.postshiba_domain_id) throw new EmailDomainError('not_found', 404)
  return { providerId: row.postshiba_domain_id, verified_at: row.verified_at }
}

/** Ask PostShiba to check the DNS again and store what it says. */
export async function verifyEmailDomain(db: SupabaseClient, client: PostShibaClient, accountId: string, id: string, auto = false): Promise<EmailDomain> {
  const row = await providerId(db, accountId, id)
  if (auto) {
    // Checks nobody asked for wait until the records are in DNS, and never come twice in a minute.
    const current = await getEmailDomain(db, accountId, id)
    const { data: seen } = await db.from('email_sending_domains').select('updated_at').eq('id', id).maybeSingle()
    const recent = Date.now() - new Date((seen as { updated_at?: string } | null)?.updated_at ?? 0).getTime() < 60_000
    if (current.sending_allowed || recent || !(await recordsPublished(current.dns_records, baseDomain(current.domain)))) return current
  }
  let latest: PostShibaDomain
  try {
    await client.verifyDomain(row.providerId)
    latest = await client.getDomain(row.providerId)
  } catch (err) {
    if (!(err instanceof PostShibaError)) throw err
    console.error('[email-domain] verify failed:', err.status, err.message)
    throw new EmailDomainError('provider', 502)
  }
  const records = dnsRecords(latest)
  const { error } = await db
    .from('email_sending_domains')
    .update({
      ...fields(latest),
      ...(records.length > 0 ? { dns_records: records } : {}),
      verified_at: latest.sending_allowed ? (row.verified_at ?? new Date().toISOString()) : null,
    })
    .eq('id', id)
    .eq('account_id', accountId)
  if (error) throw new Error(`Could not save the email domain: ${error.message}`)
  const domain = await getEmailDomain(db, accountId, id)
  // Just connected: tell the workspace (once per domain; a failed email never fails the check).
  if (domain.sending_allowed && !row.verified_at) {
    await queueEmailDomainReadyEmails(db, accountId, domain.domain).catch((e) => console.error('[email-domain] notice failed:', e))
  }
  return domain
}

/** Domains added in the last two weeks and still waiting on DNS, least recently checked first. */
export async function checkPendingDomains(db: SupabaseClient, client: PostShibaClient, limit = 20): Promise<number> {
  const { data, error } = await db
    .from('email_sending_domains')
    .select('id, account_id')
    .eq('sending_allowed', false)
    .not('postshiba_domain_id', 'is', null)
    .gt('created_at', new Date(Date.now() - 14 * 24 * 60 * 60_000).toISOString())
    .order('updated_at', { ascending: true })
    .limit(limit)
  if (error) throw new Error(`Could not list pending domains: ${error.message}`)
  let checked = 0
  for (const { id, account_id } of (data ?? []) as { id: string; account_id: string }[]) {
    try {
      await verifyEmailDomain(db, client, account_id, id, true)
      checked += 1
      // Take turns: the ones looked at longest ago come first next time.
      await db.from('email_sending_domains').update({ updated_at: new Date().toISOString() }).eq('id', id)
    } catch (e) {
      console.error('[email-domain] check failed for', id, e instanceof Error ? e.message : e)
      // Move it to the back of the queue so one broken domain cannot hold up the rest.
      await db.from('email_sending_domains').update({ updated_at: new Date().toISOString() }).eq('id', id)
    }
  }
  return checked
}

/** Drop the workspace's PostShiba tenant once it has no domains. A failure only leaves an empty tenant, which the next domain reuses. */
async function removeEmptyTenant(db: SupabaseClient, client: PostShibaClient, accountId: string): Promise<void> {
  const { count, error } = await db.from('email_sending_domains').select('id', { count: 'exact', head: true }).eq('account_id', accountId)
  if (error || (count ?? 0) > 0) return
  const { data } = await db.from('email_tenants').select('postshiba_tenant_id').eq('account_id', accountId).maybeSingle()
  const tenant = (data as { postshiba_tenant_id?: string } | null)?.postshiba_tenant_id
  if (!tenant) return
  // Its SMTP login goes first, so none outlives the tenant.
  const { data: smtp } = await db.from('email_smtp_credentials').select('postshiba_id, cluster_id').eq('account_id', accountId).maybeSingle()
  const login = smtp as { postshiba_id: string | null; cluster_id: string } | null
  if (login?.postshiba_id) {
    try {
      await client.disableSmtpCredential(login.cluster_id, login.postshiba_id)
    } catch (err) {
      if (!(err instanceof PostShibaError && err.status === 404)) {
        console.error('[email-domain] smtp delete failed:', err instanceof Error ? err.message : err)
        return
      }
    }
    await db.from('email_smtp_credentials').delete().eq('account_id', accountId)
  }
  try {
    await client.deleteTenant(tenant)
  } catch (err) {
    if (!(err instanceof PostShibaError && err.status === 404)) {
      console.error('[email-domain] tenant delete failed:', err instanceof Error ? err.message : err)
      return
    }
  }
  await db.from('email_tenants').delete().eq('account_id', accountId)
}

/** Also removes the domain's senders (database cascade). */
export async function removeEmailDomain(db: SupabaseClient, client: PostShibaClient, accountId: string, id: string): Promise<void> {
  const row = await providerId(db, accountId, id)
  // Its mailboxes first: the database cascade would forget them while PostShiba kept receiving.
  const { data: mailboxes } = await db.from('email_mailboxes').select('postshiba_inbox_id').eq('account_id', accountId).eq('domain_id', id)
  for (const m of (mailboxes ?? []) as { postshiba_inbox_id: string | null }[]) {
    if (!m.postshiba_inbox_id) continue
    try {
      await client.deleteInbox(m.postshiba_inbox_id)
    } catch (err) {
      if (!(err instanceof PostShibaError)) throw err
      if (err.status !== 404) {
        console.error('[email-domain] mailbox delete failed:', err.status, err.message)
        throw new EmailDomainError('provider', 502)
      }
    }
  }
  try {
    await client.deleteDomain(row.providerId)
  } catch (err) {
    // Already gone on their side: still drop ours.
    if (!(err instanceof PostShibaError)) throw err
    if (err.status !== 404) {
      console.error('[email-domain] delete failed:', err.status, err.message)
      throw new EmailDomainError('provider', 502)
    }
  }
  const { error } = await db.from('email_sending_domains').delete().eq('id', id).eq('account_id', accountId)
  if (error) throw new Error(`Could not remove the email domain: ${error.message}`)
  await removeEmptyTenant(db, client, accountId)
}
