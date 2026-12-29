import type { DnsRecord } from './dns'

// The two Cloudflare jobs: custom hostnames (Cloudflare for SaaS) on the ogadesk.com zone, and zones for root
// domains, ideally in a separate account so that token can never touch our own DNS.

export class CloudflareError extends Error {
  constructor(
    message: string,
    readonly codes: number[] = [],
  ) {
    super(message)
    this.name = 'CloudflareError'
  }
}

type Fetch = typeof fetch

async function call<T>(token: string, method: string, path: string, body?: unknown, fetcher: Fetch = fetch): Promise<T> {
  const res = await fetcher(`https://api.cloudflare.com/client/v4${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(15_000),
  })
  const json = (await res.json().catch(() => null)) as { success?: boolean; result?: T; errors?: { code: number; message: string }[] } | null
  if (!res.ok || !json?.success) {
    const errors = json?.errors ?? []
    throw new CloudflareError(errors.map((e) => e.message).join('; ') || `Cloudflare answered ${res.status}`, errors.map((e) => e.code))
  }
  return json.result as T
}

export interface Hostname {
  id: string
  /** Both must be 'active' before the address works. */
  status: string
  ssl?: { status?: string }
}

export function hostnames(token: string, zoneId: string, fetcher: Fetch = fetch) {
  const base = `/zones/${zoneId}/custom_hostnames`
  return {
    /** Adds it, or returns the one already there (a retry after a lost answer). */
    async add(hostname: string): Promise<Hostname> {
      try {
        return await call<Hostname>(token, 'POST', base, { hostname, ssl: { method: 'http', type: 'dv', settings: { min_tls_version: '1.2' } } }, fetcher)
      } catch (err) {
        const [existing] = await call<Hostname[]>(token, 'GET', `${base}?hostname=${encodeURIComponent(hostname)}`, undefined, fetcher)
        if (existing) return existing
        throw err
      }
    },
    get: (id: string) => call<Hostname>(token, 'GET', `${base}/${id}`, undefined, fetcher),
    remove: (id: string) => call<unknown>(token, 'DELETE', `${base}/${id}`, undefined, fetcher),
  }
}

export interface Zone {
  id: string
  name_servers: string[]
  status: string
}

export function zones(token: string, accountId: string, fetcher: Fetch = fetch) {
  return {
    async create(name: string): Promise<Zone> {
      try {
        return await call<Zone>(token, 'POST', '/zones', { name, account: { id: accountId }, type: 'full' }, fetcher)
      } catch (err) {
        // 1061: already in our account.
        if (!(err instanceof CloudflareError) || !err.codes.includes(1061)) throw err
        const [existing] = await call<Zone[]>(token, 'GET', `/zones?name=${encodeURIComponent(name)}&account.id=${accountId}`, undefined, fetcher)
        if (!existing) throw err
        return existing
      }
    },
    get: (id: string) => call<Zone>(token, 'GET', `/zones/${id}`, undefined, fetcher),
    /** Only for a zone that never went live. */
    remove: (id: string) => call<unknown>(token, 'DELETE', `/zones/${id}`, undefined, fetcher),
    /** DNS only (never proxied): the records behave as they did before the move. An identical record is fine. */
    async addRecord(zoneId: string, record: DnsRecord): Promise<void> {
      const content = record.type === 'TXT' ? `"${record.content.replace(/(["\\])/g, '\\$1')}"` : record.content
      const body: Record<string, unknown> = { type: record.type, name: record.name, content, ttl: 1, proxied: false }
      if (record.type === 'MX') body.priority = record.priority ?? 10
      if (record.type === 'CAA') {
        const [flags, tag, ...value] = record.content.split(/\s+/)
        delete body.content
        body.data = { flags: Number(flags), tag, value: value.join(' ').replace(/^"|"$/g, '') }
      }
      try {
        await call(token, 'POST', `/zones/${zoneId}/dns_records`, body, fetcher)
      } catch (err) {
        // 81057 / 81058 / 81053: that record, or that name, is already there.
        if (!(err instanceof CloudflareError) || !err.codes.some((c) => c === 81053 || c === 81057 || c === 81058)) throw err
      }
    },
  }
}
