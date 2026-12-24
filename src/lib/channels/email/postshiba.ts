import type { SupabaseClient } from '@supabase/supabase-js'

import { metaValue } from '@/lib/platform-config'

// ============================================================
// PostShiba: tenants and sending domains. Routes and field names follow
// PostShiba's published CLI (@postshiba/cli 0.2.0) and API reference.
// The key and team id are saved in the admin console.
// ============================================================

const BASE_URL = 'https://app.postshiba.com'
const TIMEOUT_MS = 15_000

export class PostShibaError extends Error {
  constructor(
    message: string,
    /** HTTP status; 0 = no answer. */
    readonly status: number,
    readonly code: string | null = null,
    /** From Retry-After, when the provider asked for a pause. */
    readonly retryAfterSec: number | null = null,
  ) {
    super(message)
    this.name = 'PostShibaError'
  }
}

export interface PostShibaDomain {
  id: string
  name: string
  dkim_status?: string
  return_path_status?: string
  dmarc_status?: string
  sending_allowed?: boolean
  suspended?: boolean
  suspended_reason?: string | null
  operator_held?: boolean
  last_verification_error?: string | null
  dkim_manual?: boolean
  dkim_txt?: string
  dkim_cname_host?: string
  dkim_cname_target?: string
  return_path_host?: string
  return_path_target?: string
  dmarc_host?: string
  dmarc_record?: string
}

export interface DnsRecord {
  type: 'CNAME' | 'TXT' | 'MX'
  name: string
  value: string
  /** MX only. */
  priority?: number
}

/** The records the customer adds at their DNS provider. */
export function dnsRecords(d: PostShibaDomain): DnsRecord[] {
  const rows: DnsRecord[] = []
  // Manual DKIM publishes the key itself; a name cannot hold both a TXT and a CNAME.
  if (d.dkim_manual && d.dkim_cname_host && d.dkim_txt) rows.push({ type: 'TXT', name: d.dkim_cname_host, value: d.dkim_txt })
  else if (d.dkim_cname_host && d.dkim_cname_target) rows.push({ type: 'CNAME', name: d.dkim_cname_host, value: d.dkim_cname_target })
  if (d.return_path_host && d.return_path_target) rows.push({ type: 'CNAME', name: d.return_path_host, value: d.return_path_target })
  if (d.dmarc_host && d.dmarc_record) rows.push({ type: 'TXT', name: d.dmarc_host, value: d.dmarc_record })
  return rows
}

export interface PostShibaInbox {
  id: string
  address?: string
  webhook_secret?: string
  mx_status?: string
  mx_target?: string
}

export interface OutboundEmail {
  from: string
  to: string[]
  subject: string
  text: string
  /** The designed version. Added for template tests; replies stay text only. */
  html?: string
  reply_to?: string
  headers?: Record<string, string>
  tenant: string
  /** Echoed back on every delivery report about this email. */
  unique_args?: Record<string, string>
}

export interface BulkEmail {
  from: string
  subject: string
  html: string
  text: string
  reply_to?: string
  headers?: Record<string, string>
  /** Bulk has no tenant field in PostShiba's documentation: leave it out. */
  tenant?: string
  unique_args?: Record<string, string>
  /** Our label for the request: the only way to find out whether a timed-out request was accepted. */
  reference: string
  messages: { to: string; name?: string; variables?: Record<string, string>; unique_args?: Record<string, string> }[]
}

export interface BulkResult {
  id: string
  reference?: string
  status?: string
  total_messages?: number
  messages?: { to: string; message_id: string }[]
}

export interface PostShibaClient {
  /** Up to 1,000 recipients, each with their own variables. No idempotency key: see findBulk. */
  sendBulk(bulk: BulkEmail): Promise<BulkResult>
  /** The accepted bulk with this reference, or null when there is none. */
  findBulk(reference: string): Promise<BulkResult | null>
  createInbox(input: { local_part: string; host: string; webhook_url: string }): Promise<PostShibaInbox>
  verifyInbox(id: string): Promise<PostShibaInbox>
  deleteInbox(id: string): Promise<void>
  /** With a cluster and a key, PostShiba answers a repeat of the same request without sending again (24 hours). */
  sendEmail(email: OutboundEmail, once?: { clusterId: string; key: string }): Promise<{ queued?: boolean; suppressed?: string[]; message_id?: string }>
  createSmtpCredential(clusterId: string, tenantId: string): Promise<{ id: string; username: string; password?: string }>
  disableSmtpCredential(clusterId: string, id: string): Promise<void>
  enableSmtpCredential(clusterId: string, id: string): Promise<void>
  createEventEndpoint(url: string, eventTypes: readonly string[]): Promise<{ id: string; secret?: string }>
  createTenant(name: string, slug: string): Promise<string>
  findTenant(slug: string): Promise<string | null>
  createDomain(name: string, tenantId: string): Promise<PostShibaDomain>
  verifyDomain(id: string): Promise<PostShibaDomain>
  getDomain(id: string): Promise<PostShibaDomain>
  deleteDomain(id: string): Promise<void>
  deleteTenant(id: string): Promise<void>
}

export function postshibaClient(apiKey: string, teamId: string, fetchImpl: typeof fetch = fetch): PostShibaClient {
  async function call<T>(method: string, path: string, body?: unknown, extra: Record<string, string> = {}): Promise<T> {
    let res: Response
    try {
      res = await fetchImpl(`${BASE_URL}${path}`, {
        method,
        headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}), ...extra },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
    } catch (err) {
      throw new PostShibaError(err instanceof Error ? err.message : 'network error', 0)
    }
    const json = (await res.json().catch(() => null)) as { error?: string; message?: string } | null
    if (!res.ok) {
      const wait = Number(res.headers?.get('retry-after'))
      throw new PostShibaError(json?.message ?? json?.error ?? `HTTP ${res.status}`, res.status, json?.error ?? null, wait > 0 ? wait : null)
    }
    return json as T
  }
  const team = `/api/v1/teams/${encodeURIComponent(teamId)}`
  const domain = (id: string) => `/api/v1/sending_domains/${encodeURIComponent(id)}`

  const inbox = (id: string) => `/api/v1/inboxes/${encodeURIComponent(id)}`

  return {
    createInbox: (input) => call('POST', `${team}/inboxes`, { inbox: { ...input, name: input.local_part, webhook_format: 'json' } }),
    verifyInbox: async (id) => {
      await call('POST', `${inbox(id)}/verify`)
      return call('GET', inbox(id))
    },
    deleteInbox: async (id) => {
      await call('DELETE', inbox(id))
    },
    sendBulk: (bulk) => call('POST', '/api/v1/emails/bulk', bulk),
    findBulk: async (reference) => {
      const list = await call<BulkResult[] | { data?: BulkResult[] }>('GET', `/api/v1/emails/bulk?reference=${encodeURIComponent(reference)}`)
      const rows = Array.isArray(list) ? list : (list.data ?? [])
      return rows.find((b) => b.reference === reference) ?? null
    },
    sendEmail: (email, once) => once
      ? call('POST', `${team}/clusters/${encodeURIComponent(once.clusterId)}/sends`, email, { 'Idempotency-Key': once.key })
      : call('POST', '/api/v1/emails', email),
    createSmtpCredential: (clusterId, tenantId) => call('POST', `${team}/clusters/${encodeURIComponent(clusterId)}/smtp_credentials`, { smtp_credential: { tenant_id: tenantId } }),
    disableSmtpCredential: async (clusterId, id) => {
      await call('DELETE', `${team}/clusters/${encodeURIComponent(clusterId)}/smtp_credentials/${encodeURIComponent(id)}`)
    },
    enableSmtpCredential: async (clusterId, id) => {
      await call('POST', `${team}/clusters/${encodeURIComponent(clusterId)}/smtp_credentials/${encodeURIComponent(id)}/enable`)
    },
    createEventEndpoint: (url, event_types) => call('POST', `${team}/webhook_endpoints`, { webhook_endpoint: { url, event_types } }),
    createTenant: async (name, slug) => (await call<{ id: string }>('POST', `${team}/tenants`, { tenant: { name, slug } })).id,
    findTenant: async (slug) => (await call<{ id: string; slug: string }[]>('GET', `${team}/tenants`)).find((t) => t.slug === slug)?.id ?? null,
    createDomain: (name, tenantId) => call('POST', `${team}/sending_domains`, { sending_domain: { name, tenant_id: tenantId } }),
    verifyDomain: (id) => call('POST', `${domain(id)}/verify`),
    getDomain: (id) => call('GET', domain(id)),
    deleteDomain: async (id) => {
      await call('DELETE', domain(id))
    },
    deleteTenant: async (id) => {
      await call('DELETE', `/api/v1/tenants/${encodeURIComponent(id)}`)
    },
  }
}

/** The platform's client, or null until the admin has saved the key and team id. */
export async function platformPostShiba(db: SupabaseClient): Promise<PostShibaClient | null> {
  const [key, team] = await Promise.all([metaValue('POSTSHIBA_API_KEY', db), metaValue('POSTSHIBA_TEAM_ID', db)])
  return key && team ? postshibaClient(key, team) : null
}
