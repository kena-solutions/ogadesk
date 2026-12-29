import type { SupabaseClient } from '@supabase/supabase-js'

import { assertWithinLimit, getLimit } from '@/lib/billing/entitlements'
import { metaValue } from '@/lib/platform-config'

import { hostnames, zones, type Hostname } from './cloudflare'
import { copyableRecords, lookup, type DnsRecord } from './dns'
import { FREE_BASE, freeNameProblem, isRootDomain, ownHostname, proofName, proofValue } from './names'

// The addresses a workspace's forms are served from. Service-role client, account already authorised.

export class DomainError extends Error {
  constructor(
    readonly code: 'unavailable' | 'invalid' | 'reserved' | 'taken' | 'not_found' | 'not_ready' | 'provider',
    readonly status = 400,
  ) {
    super(code)
    this.name = 'DomainError'
  }
}

export type DomainKind = 'free' | 'subdomain' | 'root'
export type DomainStatus = 'verifying' | 'review' | 'pending' | 'active' | 'failed' | 'removed'

export interface DomainDetails {
  nameservers?: string[]
  records?: DnsRecord[]
  /** Records we found but could not copy. */
  failed?: DnsRecord[]
  wwwHostnameId?: string
  /** The nameservers moved to us at some point, so the zone holds live DNS and is never deleted. */
  zoneLive?: boolean
  error?: string
}

export interface DomainRow {
  id: string
  account_id: string | null
  hostname: string
  kind: DomainKind
  status: DomainStatus
  verify_token: string
  verified_at: string | null
  cf_hostname_id: string | null
  cf_zone_id: string | null
  details: DomainDetails
  home_form_id: string | null
  created_at: string
  expires_at: string | null
}

const COLUMNS = 'id, account_id, hostname, kind, status, verify_token, verified_at, cf_hostname_id, cf_zone_id, details, home_form_id, created_at, expires_at'
const WAITING: DomainStatus[] = ['verifying', 'review', 'pending']
const HOURS_72 = 72 * 3600_000

export interface DomainConfig {
  enabled: boolean
  /** What a customer's CNAME points at. */
  target: string
  saas: { token: string; zoneId: string } | null
  rootZones: { token: string; accountId: string } | null
}

export async function domainConfig(db: SupabaseClient): Promise<DomainConfig> {
  const [on, token, zoneId, target, zonesToken, accountId] = await Promise.all(
    (['DOMAINS_ENABLED', 'CF_SAAS_TOKEN', 'CF_SAAS_ZONE_ID', 'DOMAINS_CNAME_TARGET', 'CF_ZONES_TOKEN', 'CF_ZONES_ACCOUNT_ID'] as const).map((k) => metaValue(k, db)),
  )
  return {
    enabled: on === 'on',
    target: target || `domains.${FREE_BASE}`,
    saas: token && zoneId ? { token, zoneId } : null,
    rootZones: zonesToken && accountId ? { token: zonesToken, accountId } : null,
  }
}

/** What the services need, so tests can stand in for Cloudflare and DNS. */
export interface Deps {
  config: DomainConfig
  fetcher?: typeof fetch
  now?: () => Date
}

const nowOf = (d: Deps) => (d.now ?? (() => new Date()))()
const saasOf = (d: Deps) => {
  if (!d.config.saas) throw new DomainError('unavailable', 503)
  return hostnames(d.config.saas.token, d.config.saas.zoneId, d.fetcher)
}
const zonesOf = (d: Deps) => {
  if (!d.config.rootZones) throw new DomainError('unavailable', 503)
  return zones(d.config.rootZones.token, d.config.rootZones.accountId, d.fetcher)
}

export async function listDomains(db: SupabaseClient, accountId: string): Promise<DomainRow[]> {
  const { data, error } = await db.from('account_domains').select(COLUMNS).eq('account_id', accountId).order('created_at')
  if (error) throw new Error(`Could not read the domains: ${error.message}`)
  return (data ?? []) as DomainRow[]
}

async function ownRow(db: SupabaseClient, accountId: string, id: string): Promise<DomainRow> {
  const { data } = await db.from('account_domains').select(COLUMNS).eq('account_id', accountId).eq('id', id).maybeSingle()
  if (!data) throw new DomainError('not_found', 404)
  return data as DomainRow
}

async function update(db: SupabaseClient, row: DomainRow, patch: Partial<DomainRow> & { checked_at?: string }): Promise<DomainRow> {
  const { error } = await db.from('account_domains').update(patch).eq('id', row.id)
  if (error) {
    // Another workspace proved this hostname first.
    if (error.code === '23505') throw new DomainError('taken', 409)
    throw new Error(`Could not save the domain: ${error.message}`)
  }
  return { ...row, ...patch }
}

async function proven(db: SupabaseClient, hostname: string): Promise<DomainRow | null> {
  const { data } = await db.from('account_domains').select(COLUMNS).eq('hostname', hostname).not('verified_at', 'is', null).maybeSingle()
  return (data as DomainRow | null) ?? null
}

const ownCount = (rows: DomainRow[]) => rows.filter((r) => r.kind !== 'free' && r.status !== 'removed').length

export async function domainAllowance(db: SupabaseClient, accountId: string, rows: DomainRow[]) {
  const { limit } = await getLimit(db, accountId, 'custom_domains_max')
  return { limit, used: ownCount(rows) }
}

/** `acme` → acme.ogadesk.com, live at once. One per workspace; a new name replaces the old. */
export async function addFreeDomain(db: SupabaseClient, accountId: string, name: string, deps: Deps): Promise<DomainRow> {
  if (!deps.config.enabled) throw new DomainError('unavailable', 503)
  const label = name.trim().toLowerCase()
  const problem = freeNameProblem(label)
  if (problem) throw new DomainError(problem === 'reserved' ? 'reserved' : 'invalid')
  const hostname = `${label}.${FREE_BASE}`
  const holder = await proven(db, hostname)
  if (holder && holder.account_id !== accountId) throw new DomainError('taken', 409)
  if (holder) return holder
  const current = (await listDomains(db, accountId)).find((r) => r.kind === 'free')
  const values = { hostname, status: 'active' as const, verified_at: nowOf(deps).toISOString() }
  if (current) return update(db, current, values)
  const { data, error } = await db.from('account_domains').insert({ account_id: accountId, kind: 'free', ...values }).select(COLUMNS).single()
  if (error?.code === '23505') throw new DomainError('taken', 409)
  if (error || !data) throw new Error(`Could not add the address: ${error?.message}`)
  return data as DomainRow
}

/** A customer's own hostname. Nothing happens at Cloudflare until the TXT record proves it is theirs. */
export async function addOwnDomain(db: SupabaseClient, accountId: string, input: string, deps: Deps): Promise<DomainRow> {
  if (!deps.config.enabled || !deps.config.saas) throw new DomainError('unavailable', 503)
  const hostname = ownHostname(input)
  if (!hostname) throw new DomainError('invalid')
  const kind: DomainKind = isRootDomain(hostname) ? 'root' : 'subdomain'
  if (kind === 'root' && !deps.config.rootZones) throw new DomainError('unavailable', 503)

  const rows = await listDomains(db, accountId)
  const mine = rows.find((r) => r.hostname === hostname)
  if (mine && mine.status !== 'removed') return mine
  const holder = await proven(db, hostname)
  if (holder && holder.account_id !== accountId) throw new DomainError('taken', 409)
  await assertWithinLimit(db, accountId, 'custom_domains_max', ownCount(rows))

  const expires_at = new Date(nowOf(deps).getTime() + HOURS_72).toISOString()
  // A root domain brought back: its DNS is already with us, so the earlier proof stands.
  if (mine) return update(db, mine, { status: mine.cf_zone_id ? 'pending' : 'verifying', expires_at })
  const verify_token = crypto.randomUUID().replace(/-/g, '')
  const { data, error } = await db
    .from('account_domains')
    .insert({ account_id: accountId, hostname, kind, status: 'verifying', verify_token, expires_at })
    .select(COLUMNS)
    .single()
  if (error || !data) throw new Error(`Could not add the domain: ${error?.message}`)
  return data as DomainRow
}

const live = (h: Hostname) => h.status === 'active' && h.ssl?.status === 'active'

/** Creates the zone, copies what DNS shows today and points the root and www at us. */
async function prepareZone(db: SupabaseClient, row: DomainRow, deps: Deps): Promise<DomainRow> {
  const api = zonesOf(deps)
  const records = await copyableRecords(row.hostname, deps.fetcher)
  const zone = await api.create(row.hostname)
  const failed: DnsRecord[] = []
  for (const record of records) await api.addRecord(zone.id, record).catch(() => failed.push(record))
  for (const name of [row.hostname, `www.${row.hostname}`]) await api.addRecord(zone.id, { type: 'CNAME', name, content: deps.config.target })
  return update(db, row, { status: 'review', cf_zone_id: zone.id, details: { nameservers: zone.name_servers, records: records.filter((r) => !failed.includes(r)), failed } })
}

/** Moves one domain as far along as it can go. */
export async function checkDomain(db: SupabaseClient, row: DomainRow, deps: Deps): Promise<DomainRow> {
  if (row.kind === 'free' || row.status === 'active' || row.status === 'removed') return row
  let current = row
  const checked_at = nowOf(deps).toISOString()

  if (current.status === 'failed') {
    const root = current.kind === 'root'
    const status: DomainStatus = !current.verified_at || (root && !current.cf_zone_id) ? 'verifying' : root && !current.cf_hostname_id ? 'review' : 'pending'
    current = await update(db, current, { status, expires_at: new Date(nowOf(deps).getTime() + HOURS_72).toISOString() })
  }

  if (!current.verified_at) {
    const txt = await lookup(proofName(current.hostname), 'TXT', deps.fetcher)
    if (!txt.some((r) => r.content.trim() === proofValue(current.verify_token))) return update(db, current, { checked_at })
    current = await update(db, current, { verified_at: checked_at })
  }

  if (current.kind === 'root') {
    if (current.status === 'verifying') return prepareZone(db, current, deps)
    if (current.status === 'review') return current
  }

  const api = saasOf(deps)
  const patch: Partial<DomainRow> & { checked_at: string } = { status: 'pending', checked_at }
  let hostname: Hostname
  if (current.cf_hostname_id) hostname = await api.get(current.cf_hostname_id)
  else {
    hostname = await api.add(current.hostname)
    patch.cf_hostname_id = hostname.id
    if (current.kind === 'root') patch.details = { ...current.details, wwwHostnameId: (await api.add(`www.${current.hostname}`)).id }
  }

  let ready = live(hostname)
  if (current.kind === 'root' && current.cf_zone_id) {
    const zone = await zonesOf(deps).get(current.cf_zone_id)
    if (zone.status === 'active') patch.details = { ...(patch.details ?? current.details), zoneLive: true }
    else ready = false
  }
  if (ready) Object.assign(patch, { status: 'active', expires_at: null })
  return update(db, current, patch)
}

export async function checkOwnDomain(db: SupabaseClient, accountId: string, id: string, deps: Deps): Promise<DomainRow> {
  return checkDomain(db, await ownRow(db, accountId, id), deps)
}

/** The customer has looked over the copied records: show the nameservers and start waiting for the move. */
export async function confirmRecords(db: SupabaseClient, accountId: string, id: string, deps: Deps): Promise<DomainRow> {
  const row = await ownRow(db, accountId, id)
  if (row.status !== 'review') throw new DomainError('not_ready', 409)
  const next = await update(db, row, { status: 'pending', expires_at: new Date(nowOf(deps).getTime() + HOURS_72).toISOString() })
  return checkDomain(db, next, deps)
}

/** Which form the domain's front page shows. */
export async function setHomeForm(db: SupabaseClient, accountId: string, id: string, formId: string | null): Promise<DomainRow> {
  const row = await ownRow(db, accountId, id)
  if (formId) {
    const { data } = await db.from('forms').select('id').eq('account_id', accountId).eq('id', formId).maybeSingle()
    if (!data) throw new DomainError('not_found', 404)
  }
  return update(db, row, { home_form_id: formId })
}

/** id → https origin of the workspace's live addresses, for the links handed out. Empty if they cannot be read. */
export async function domainOrigins(db: SupabaseClient, accountId: string): Promise<Map<string, string>> {
  const rows = await listDomains(db, accountId).catch(() => [])
  return new Map(rows.filter((r) => r.status === 'active').map((r) => [r.id, `https://${r.hostname}`]))
}

/** Takes a row out of Cloudflare. Returns 'kept' for a root domain whose DNS lives with us. */
async function release(row: DomainRow, deps: Deps): Promise<'gone' | 'kept'> {
  const ids = [row.cf_hostname_id, row.details.wwwHostnameId].filter((x): x is string => !!x)
  if (ids.length) {
    const api = saasOf(deps)
    // Already gone at Cloudflare is as good as removed; anything else must not leave the address working.
    for (const id of ids) await api.remove(id).catch(async (err) => { if (await api.get(id).then(() => true, () => false)) throw err })
  }
  if (!row.cf_zone_id) return 'gone'
  const api = zonesOf(deps)
  const zone = await api.get(row.cf_zone_id).catch(() => null)
  if (!zone) return 'gone'
  if (row.details.zoneLive || zone.status === 'active') return 'kept'
  await api.remove(row.cf_zone_id)
  return 'gone'
}

export async function removeDomain(db: SupabaseClient, accountId: string, id: string, deps: Deps): Promise<void> {
  const row = await ownRow(db, accountId, id)
  if ((await release(row, deps)) === 'kept') {
    const details = { ...row.details, wwwHostnameId: undefined }
    await update(db, row, { status: 'removed', cf_hostname_id: null, home_form_id: null, expires_at: null, details: { ...details, zoneLive: true } })
    return
  }
  const { error } = await db.from('account_domains').delete().eq('id', row.id)
  if (error) throw new Error(`Could not remove the domain: ${error.message}`)
}

export interface Served {
  accountId: string
  homeFormId: string | null
}

/**
 * The workspace a hostname serves, or null. Own domains beyond the plan's number stop serving, newest first, so a
 * downgrade keeps the oldest.
 */
export async function servingDomain(db: SupabaseClient, host: string): Promise<Served | null> {
  let row = await proven(db, host)
  if (!row && host.startsWith('www.')) {
    const root = await proven(db, host.slice(4))
    row = root?.kind === 'root' ? root : null
  }
  if (!row || row.status !== 'active' || !row.account_id) return null
  if (row.kind !== 'free') {
    const [{ limit }, rows] = await Promise.all([getLimit(db, row.account_id, 'custom_domains_max'), listDomains(db, row.account_id)])
    const position = rows.filter((r) => r.kind !== 'free' && r.status === 'active').findIndex((r) => r.id === row.id)
    if (limit !== null && position >= limit) return null
  }
  return { accountId: row.account_id, homeFormId: row.home_form_id }
}

/** Cron: moves waiting domains on, expires the ones nobody finished and clears deleted workspaces out of Cloudflare. */
export async function sweepDomains(db: SupabaseClient, deps: Deps, max = 20): Promise<{ checked: number; removed: number }> {
  const now = nowOf(deps).toISOString()
  await db.from('account_domains').update({ status: 'failed' }).in('status', WAITING).lt('expires_at', now)

  let removed = 0
  const { data: orphans } = await db.from('account_domains').select(COLUMNS).is('account_id', null).limit(max)
  for (const row of (orphans ?? []) as DomainRow[]) {
    try {
      await release(row, deps)
      await db.from('account_domains').delete().eq('id', row.id)
      removed++
    } catch (err) {
      console.error('[domains] cleanup failed:', row.hostname, err instanceof Error ? err.message : err)
    }
  }

  let checked = 0
  const { data } = await db.from('account_domains').select(COLUMNS).in('status', ['verifying', 'pending']).order('checked_at', { nullsFirst: true }).limit(max)
  for (const row of (data ?? []) as DomainRow[]) {
    try {
      await checkDomain(db, row, deps)
      checked++
    } catch (err) {
      console.error('[domains] check failed:', row.hostname, err instanceof Error ? err.message : err)
      // Still counts as a look, so one broken domain does not hold the queue.
      await db.from('account_domains').update({ checked_at: now }).eq('id', row.id)
    }
  }
  return { checked, removed }
}
