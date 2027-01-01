import type { SupabaseClient } from '@supabase/supabase-js'

import { assertWithinLimit, getLimit } from '@/lib/billing/entitlements'
import { metaValue } from '@/lib/platform-config'

import { hostnames, zones, type Hostname } from './cloudflare'
import { copyableRecords, lookup, type DnsRecord } from './dns'
import { BASE_DOMAIN, isRootDomain, ownHostname, proofName, proofValue } from './names'

// The addresses a workspace's forms are served from. Service-role client, account already authorised.

export class DomainError extends Error {
  constructor(
    readonly code: 'unavailable' | 'invalid' | 'taken' | 'not_found' | 'not_ready' | 'provider' | 'path_taken',
    readonly status = 400,
  ) {
    super(code)
    this.name = 'DomainError'
  }
}

export type DomainKind = 'subdomain' | 'root'
export type DomainStatus = 'verifying' | 'review' | 'pending' | 'active' | 'failed' | 'removed'

/** What the last look found still missing. */
export type Waiting = 'txt' | 'cname' | 'nameservers' | 'certificate'

export interface DomainDetails {
  waiting?: Waiting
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
  created_at: string
  expires_at: string | null
  checked_at?: string | null
}

const COLUMNS = 'id, account_id, hostname, kind, status, verify_token, verified_at, cf_hostname_id, cf_zone_id, details, created_at, expires_at, checked_at'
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
    target: target || `domains.${BASE_DOMAIN}`,
    saas: token && zoneId ? { token, zoneId } : null,
    rootZones: zonesToken && accountId ? { token: zonesToken, accountId } : null,
  }
}

/** What the services need, so tests can stand in for Cloudflare and DNS. */
export interface Deps {
  config: DomainConfig
  fetcher?: typeof fetch
  now?: () => Date
  /** Tells the workspace how a domain is getting on. */
  notify?: (row: DomainRow, event: DomainEvent) => Promise<unknown>
}

/** 'waiting' is the nudge, sent once a domain has been stuck for a day. */
export type DomainEvent = 'live' | 'waiting' | 'failed'
const NUDGE_WHEN_LEFT = 48 * 3600_000

/** An email that cannot be sent never holds a domain back. */
async function tell(deps: Deps, row: DomainRow, event: DomainEvent): Promise<void> {
  if (!row.account_id) return
  await deps.notify?.(row, event).catch((err) => console.error('[domains] notice failed:', row.hostname, err instanceof Error ? err.message : err))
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

async function update(db: SupabaseClient, row: DomainRow, patch: Partial<DomainRow>): Promise<DomainRow> {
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

const ownCount = (rows: DomainRow[]) => rows.filter((r) => r.status !== 'removed').length

export async function domainAllowance(db: SupabaseClient, accountId: string, rows: DomainRow[]) {
  const { limit } = await getLimit(db, accountId, 'custom_domains_max')
  return { limit, used: ownCount(rows) }
}

/** Another workspace is setting this root domain up. Without a TXT record first, only one at a time may. */
async function claimedElsewhere(db: SupabaseClient, accountId: string | null, hostname: string): Promise<boolean> {
  const { data } = await db.from('account_domains').select(COLUMNS).eq('hostname', hostname).eq('kind', 'root').in('status', WAITING)
  return ((data ?? []) as DomainRow[]).some((r) => r.account_id !== accountId)
}

/**
 * A customer's own hostname. A subdomain does nothing at Cloudflare until its TXT record proves it is theirs; a root
 * domain gets its nameservers straight away, and moving to them is the proof.
 */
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
  if (kind === 'root' && (await claimedElsewhere(db, accountId, hostname))) throw new DomainError('taken', 409)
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
  if (error?.code === '23505') throw new DomainError('taken', 409)
  if (error || !data) throw new Error(`Could not add the domain: ${error?.message}`)
  const row = data as DomainRow
  if (kind !== 'root') return row
  try {
    return await setUpZone(db, row, deps)
  } catch (err) {
    if (err instanceof DomainError) {
      await db.from('account_domains').delete().eq('id', row.id)
      throw err
    }
    // Cloudflare did not answer: the row waits, and the cron tries again.
    console.error('[domains] zone setup failed:', hostname, err instanceof Error ? err.message : err)
    return { ...row, details: { error: 'zone' } }
  }
}

/** prepareZone, noting on the row when it is Cloudflare that refused, so the screen does not just say "preparing". */
async function setUpZone(db: SupabaseClient, row: DomainRow, deps: Deps): Promise<DomainRow> {
  try {
    return await prepareZone(db, row, deps)
  } catch (err) {
    if (!(err instanceof DomainError)) await update(db, row, { checked_at: nowOf(deps).toISOString(), details: { ...row.details, error: 'zone' } })
    throw err
  }
}

const live = (h: Hostname) => h.status === 'active' && h.ssl?.status === 'active'

/** Creates the zone, copies what DNS shows today and points the root and www at us. */
async function prepareZone(db: SupabaseClient, row: DomainRow, deps: Deps): Promise<DomainRow> {
  const api = zonesOf(deps)
  const records = await copyableRecords(row.hostname, deps.fetcher)
  const zone = await api.create(row.hostname)
  // Already live with us, so it belongs to whoever moved it here: never handed to someone new.
  if (zone.status === 'active') throw new DomainError('taken', 409)
  const failed: DnsRecord[] = []
  for (const record of records) await api.addRecord(zone.id, record).catch(() => failed.push(record))
  for (const name of [row.hostname, `www.${row.hostname}`]) await api.addRecord(zone.id, { type: 'CNAME', name, content: deps.config.target })
  return update(db, row, {
    status: 'pending',
    cf_zone_id: zone.id,
    details: { nameservers: zone.name_servers, records: records.filter((r) => !failed.includes(r)), failed, waiting: 'nameservers' },
  })
}

/** Moves one domain as far along as it can go. */
export async function checkDomain(db: SupabaseClient, row: DomainRow, deps: Deps): Promise<DomainRow> {
  if (row.status === 'active' || row.status === 'removed') return row
  let current = row
  const checked_at = nowOf(deps).toISOString()
  const root = current.kind === 'root'
  const later = () => new Date(nowOf(deps).getTime() + HOURS_72).toISOString()

  if (current.status === 'failed') {
    if (root && !current.verified_at && (await claimedElsewhere(db, current.account_id, current.hostname))) throw new DomainError('taken', 409)
    const status: DomainStatus = root ? (current.cf_zone_id ? 'pending' : 'verifying') : current.verified_at ? 'pending' : 'verifying'
    current = await update(db, current, { status, expires_at: later() })
  }

  if (root) {
    if (!current.cf_zone_id) return setUpZone(db, current, deps)
    const zone = await zonesOf(deps).get(current.cf_zone_id)
    if (zone.status !== 'active' && !current.details.zoneLive) {
      return update(db, current, { status: 'pending', checked_at, details: { ...current.details, waiting: 'nameservers' } })
    }
    // The nameservers are ours: that is the proof. The certificate gets its own 72 hours.
    if (!current.verified_at) current = await update(db, current, { verified_at: checked_at, expires_at: later() })
    current = { ...current, details: { ...current.details, zoneLive: true } }
  } else if (!current.verified_at) {
    const txt = await lookup(proofName(current.hostname), 'TXT', deps.fetcher)
    if (!txt.some((r) => r.content.trim() === proofValue(current.verify_token))) return update(db, current, { checked_at, details: { ...current.details, waiting: 'txt' } })
    current = await update(db, current, { verified_at: checked_at })
  }

  const api = saasOf(deps)
  const patch: Partial<DomainRow> = { status: 'pending', checked_at, details: current.details }
  let hostname: Hostname
  if (current.cf_hostname_id) hostname = await api.get(current.cf_hostname_id)
  else {
    hostname = await api.add(current.hostname)
    patch.cf_hostname_id = hostname.id
    if (root) patch.details = { ...current.details, wwwHostnameId: (await api.add(`www.${current.hostname}`)).id }
  }

  let waiting: Waiting | undefined
  if (!live(hostname)) waiting = !root && !(await pointsAtUs(current.hostname, deps)) ? 'cname' : 'certificate'
  patch.details = { ...(patch.details ?? current.details), waiting }
  if (!waiting) Object.assign(patch, { status: 'active', expires_at: null })
  const next = await update(db, current, patch)
  if (next.status === 'active') await tell(deps, next, 'live')
  return next
}

/** Whether the CNAME is in place. A lookup that fails says nothing, so it is not reported as missing. */
async function pointsAtUs(hostname: string, deps: Deps): Promise<boolean> {
  const found = await lookup(hostname, 'CNAME', deps.fetcher).catch(() => null)
  return !found || found.some((r) => r.content.toLowerCase() === deps.config.target.toLowerCase())
}

export async function checkOwnDomain(db: SupabaseClient, accountId: string, id: string, deps: Deps): Promise<DomainRow> {
  return checkDomain(db, await ownRow(db, accountId, id), deps)
}

/** Takes a row out of Cloudflare. Returns 'kept' for a root domain whose DNS lives with us. */
async function release(db: SupabaseClient, row: DomainRow, deps: Deps): Promise<'gone' | 'kept'> {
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
  // Another claim on the same domain may be waiting on this zone.
  {
    const { data } = await db.from('account_domains').select('id').eq('cf_zone_id', row.cf_zone_id)
    if (((data ?? []) as { id: string }[]).some((r) => r.id !== row.id)) return 'gone'
  }
  await api.remove(row.cf_zone_id)
  return 'gone'
}

export async function removeDomain(db: SupabaseClient, accountId: string, id: string, deps: Deps): Promise<void> {
  const row = await ownRow(db, accountId, id)
  if ((await release(db, row, deps)) === 'kept') {
    const details = { ...row.details, wwwHostnameId: undefined }
    await db.from('form_addresses').delete().eq('domain_id', row.id)
    await update(db, row, { status: 'removed', cf_hostname_id: null, expires_at: null, details: { ...details, zoneLive: true } })
    return
  }
  const { error } = await db.from('account_domains').delete().eq('id', row.id)
  if (error) throw new Error(`Could not remove the domain: ${error.message}`)
}

export interface Served {
  accountId: string
  domainId: string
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
  const [{ limit }, rows] = await Promise.all([getLimit(db, row.account_id, 'custom_domains_max'), listDomains(db, row.account_id)])
  const position = rows.filter((r) => r.status === 'active').findIndex((r) => r.id === row.id)
  if (limit !== null && position >= limit) return null
  return { accountId: row.account_id, domainId: row.id }
}

/** Cron: moves waiting domains on, expires the ones nobody finished and clears deleted workspaces out of Cloudflare. */
export async function sweepDomains(db: SupabaseClient, deps: Deps, max = 20): Promise<{ checked: number; removed: number }> {
  const now = nowOf(deps).toISOString()
  const { data: expired } = await db.from('account_domains').update({ status: 'failed' }).in('status', WAITING).lt('expires_at', now).select(COLUMNS)
  for (const row of (expired ?? []) as DomainRow[]) await tell(deps, row, 'failed')

  let removed = 0
  const { data: orphans } = await db.from('account_domains').select(COLUMNS).is('account_id', null).limit(max)
  for (const row of (orphans ?? []) as DomainRow[]) {
    try {
      await release(db, row, deps)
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
      const next = await checkDomain(db, row, deps)
      checked++
      if (next.status === 'pending' || next.status === 'verifying') {
        if (next.expires_at && Date.parse(next.expires_at) - nowOf(deps).getTime() < NUDGE_WHEN_LEFT) await tell(deps, next, 'waiting')
      }
    } catch (err) {
      console.error('[domains] check failed:', row.hostname, err instanceof Error ? err.message : err)
      // Still counts as a look, so one broken domain does not hold the queue.
      await db.from('account_domains').update({ checked_at: now }).eq('id', row.id)
    }
  }
  return { checked, removed }
}
