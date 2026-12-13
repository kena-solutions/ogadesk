// Google People API (contacts) helpers: what a Google contact looks like for us, and the few calls the sync needs.
// Fetch-only (Workers). Every call takes the access token and a fetch so tests can fake Google.

const BASE = 'https://people.googleapis.com/v1'
const FIELDS = 'names,phoneNumbers,emailAddresses,organizations,metadata,memberships'
const WRITE_FIELDS = 'names,phoneNumbers,emailAddresses,organizations'

export class PeopleError extends Error {
  constructor(message: string, readonly status: number) {
    super(message)
    this.name = 'PeopleError'
  }
}

export interface GPerson {
  resourceName: string
  etag?: string
  names?: { displayName?: string; givenName?: string; familyName?: string }[]
  phoneNumbers?: { value?: string; canonicalForm?: string }[]
  emailAddresses?: { value?: string }[]
  organizations?: { name?: string }[]
  metadata?: { deleted?: boolean; sources?: { updateTime?: string }[] }
  memberships?: { contactGroupMembership?: { contactGroupResourceName?: string } }[]
}

/** The fields we keep in step, in OgaDesk's shape. */
export interface Mapped {
  name: string
  phone: string
  email: string
  company: string
}

export async function people(token: string, path: string, init: RequestInit, f: typeof fetch = fetch): Promise<Record<string, unknown>> {
  const res = await f(`${BASE}${path}`, {
    ...init,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    signal: AbortSignal.timeout(20_000),
  })
  const j = (await res.json().catch(() => ({}))) as Record<string, unknown>
  if (!res.ok) throw new PeopleError(`Google Contacts: ${(j.error as { message?: string } | undefined)?.message ?? `HTTP ${res.status}`}`, res.status)
  return j
}

/** A Google person → the fields we sync. The phone is the number Google normalised (+E.164) when it has one. */
export function mapFromGoogle(p: GPerson): Mapped {
  const phone = p.phoneNumbers?.[0]
  return {
    name: (p.names?.[0]?.displayName ?? '').trim(),
    phone: (phone?.canonicalForm ?? phone?.value ?? '').trim(),
    email: (p.emailAddresses?.[0]?.value ?? '').trim().toLowerCase(),
    company: (p.organizations?.[0]?.name ?? '').trim(),
  }
}

/** OgaDesk fields → a Google person body (only the synced fields, so nothing else on the Google contact is touched). */
export function toGoogleBody(m: Mapped): Record<string, unknown> {
  const parts = m.name.split(/\s+/).filter(Boolean)
  const body: Record<string, unknown> = {}
  if (m.name) body.names = [{ givenName: parts.length > 1 ? parts.slice(0, -1).join(' ') : parts[0], familyName: parts.length > 1 ? parts[parts.length - 1] : undefined }]
  if (m.phone) body.phoneNumbers = [{ value: m.phone.startsWith('+') ? m.phone : `+${m.phone.replace(/\D/g, '')}`, type: 'mobile' }]
  if (m.email) body.emailAddresses = [{ value: m.email }]
  if (m.company) body.organizations = [{ name: m.company }]
  return body
}

/** A short fingerprint of the synced fields (same on both sides when nothing really changed). */
export async function hashMapped(m: Mapped): Promise<string> {
  const phone = m.phone.replace(/\D/g, '')
  const text = [m.name.trim().toLowerCase(), phone, m.email.trim().toLowerCase(), m.company.trim().toLowerCase()].join('\u0001')
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return Array.from(new Uint8Array(buf)).slice(0, 12).map((b) => b.toString(16).padStart(2, '0')).join('')
}

export const updateTimeOf = (p: GPerson): string | null => p.metadata?.sources?.find((s) => s.updateTime)?.updateTime ?? null

const GROUP_NAME = 'OgaDesk'

/** The "OgaDesk" label (contact group) every pushed contact joins; found by name, created on first use. */
export async function ensureGroup(token: string, f: typeof fetch = fetch): Promise<string> {
  const find = async (): Promise<string | null> => {
    let pageToken: string | undefined
    do {
      const q = new URLSearchParams({ pageSize: '200', groupFields: 'name,groupType' })
      if (pageToken) q.set('pageToken', pageToken)
      const list = await people(token, `/contactGroups?${q}`, { method: 'GET' }, f)
      const hit = (list.contactGroups as { resourceName: string; name?: string; groupType?: string }[] | undefined)?.find((g) => g.name === GROUP_NAME && g.groupType !== 'SYSTEM_CONTACT_GROUP')
      if (hit) return hit.resourceName
      pageToken = typeof list.nextPageToken === 'string' ? list.nextPageToken : undefined
    } while (pageToken)
    return null
  }
  const have = await find()
  if (have) return have
  try {
    const made = await people(token, '/contactGroups', { method: 'POST', body: JSON.stringify({ contactGroup: { name: GROUP_NAME } }) }, f)
    return String(made.resourceName)
  } catch (e) {
    // Someone (or an earlier run) created it a moment ago: use that one.
    if (e instanceof PeopleError && e.status === 409) {
      const again = await find()
      if (again) return again
    }
    throw e
  }
}

export async function addToGroup(token: string, group: string, resourceNames: string[], f: typeof fetch = fetch): Promise<void> {
  for (let i = 0; i < resourceNames.length; i += 1000) {
    await people(token, `/${group}/members:modify`, { method: 'POST', body: JSON.stringify({ resourceNamesToAdd: resourceNames.slice(i, i + 1000) }) }, f)
  }
}

/** One page of the account's contacts. `syncToken` asks only for what changed since the last run. */
export async function listConnections(
  token: string,
  opts: { pageToken?: string; syncToken?: string; pageSize?: number },
  f: typeof fetch = fetch,
): Promise<{ people: GPerson[]; nextPageToken: string | null; nextSyncToken: string | null; total: number | null }> {
  const q = new URLSearchParams({ personFields: FIELDS, pageSize: String(opts.pageSize ?? 100), requestSyncToken: 'true' })
  if (opts.pageToken) q.set('pageToken', opts.pageToken)
  if (opts.syncToken) q.set('syncToken', opts.syncToken)
  const j = await people(token, `/people/me/connections?${q}`, { method: 'GET' }, f)
  return {
    people: (j.connections as GPerson[] | undefined) ?? [],
    nextPageToken: typeof j.nextPageToken === 'string' ? j.nextPageToken : null,
    nextSyncToken: typeof j.nextSyncToken === 'string' ? j.nextSyncToken : null,
    total: typeof j.totalPeople === 'number' ? j.totalPeople : typeof j.totalItems === 'number' ? j.totalItems : null,
  }
}

/** Create up to 200 contacts. Returns the created people in request order. */
export async function batchCreate(token: string, bodies: Record<string, unknown>[], f: typeof fetch = fetch): Promise<GPerson[]> {
  if (bodies.length === 0) return []
  const j = await people(token, '/people:batchCreateContacts', { method: 'POST', body: JSON.stringify({ contacts: bodies.map((contactPerson) => ({ contactPerson })), readMask: 'metadata' }) }, f)
  return ((j.createdPeople as { person?: GPerson }[] | undefined) ?? []).map((c) => c.person ?? ({} as GPerson))
}

/** Update up to 200 contacts (each body carries its etag). Returns resourceName → new person. */
export async function batchUpdate(token: string, updates: Record<string, Record<string, unknown>>, f: typeof fetch = fetch): Promise<Record<string, GPerson>> {
  if (Object.keys(updates).length === 0) return {}
  const j = await people(token, '/people:batchUpdateContacts', { method: 'POST', body: JSON.stringify({ contacts: updates, updateMask: WRITE_FIELDS, readMask: 'metadata' }) }, f)
  return (j.updateResult as Record<string, { person?: GPerson }> | undefined) ? Object.fromEntries(Object.entries(j.updateResult as Record<string, { person?: GPerson }>).map(([k, v]) => [k, v.person ?? ({} as GPerson)])) : {}
}

export async function batchDelete(token: string, resourceNames: string[], f: typeof fetch = fetch): Promise<void> {
  if (resourceNames.length === 0) return
  await people(token, '/people:batchDeleteContacts', { method: 'POST', body: JSON.stringify({ resourceNames }) }, f)
}

/** Fresh etags (and existence) for contacts we are about to update: a missing entry means it was deleted in Google. */
export async function batchGet(token: string, resourceNames: string[], f: typeof fetch = fetch): Promise<Record<string, GPerson>> {
  const out: Record<string, GPerson> = {}
  if (resourceNames.length === 0) return out
  const q = new URLSearchParams({ personFields: 'metadata' })
  for (const r of resourceNames) q.append('resourceNames', r)
  const j = await people(token, `/people:batchGet?${q}`, { method: 'GET' }, f)
  for (const r of (j.responses as { requestedResourceName?: string; person?: GPerson }[] | undefined) ?? []) {
    if (r.person && !r.person.metadata?.deleted && r.requestedResourceName) out[r.requestedResourceName] = r.person
  }
  return out
}

/** Remove the "OgaDesk" label itself (never the contacts in it). */
export async function deleteGroup(token: string, group: string, f: typeof fetch = fetch): Promise<void> {
  await people(token, `/${group}?deleteContacts=false`, { method: 'DELETE' }, f)
}
