// Two-way sync between a workspace's contacts and one connected Google account (People API).
//
//   pull  Google → OgaDesk: what changed in Google since the last run (People "sync token"). New Google contacts with a
//         phone number become OgaDesk contacts (same de-dup as every other way a contact is created); edits update the
//         linked contact. A contact deleted in Google is only unlinked, never deleted here.
//   push  OgaDesk → Google: new and edited contacts (optionally only those with chosen tags) go to Google inside an
//         "OgaDesk" label. A contact deleted here is removed from Google only when the workspace switched that on.
//
// Each link remembers a fingerprint of the synced fields (name, phone, email, company). A change counts only when the
// fingerprint differs, so the two sides never ping-pong. When both sides changed, the most recent edit wins.
// Work is batched (about 200 contacts a step); a big first sync continues over the next runs from saved cursors.

import type { SupabaseClient } from '@supabase/supabase-js'

import { calendarAccessToken } from '@/lib/ai/tools/executors/google-calendar'
import { resolveAuditUserId, findOrCreateContact } from '@/lib/api/v1/contacts'
import { resolveImportTagIds } from '@/lib/contacts/resolve-import-tags'
import { addContactTagAndDispatch } from '@/lib/contacts/tag-events'
import { normalizePhone, parseInternationalPhone } from '@/lib/whatsapp/phone-utils'
import { decrypt } from '@/lib/whatsapp/encryption'
import {
  addToGroup, batchCreate, batchDelete, batchGet, batchUpdate, ensureGroup, hashMapped, listConnections, mapFromGoogle, toGoogleBody, updateTimeOf,
  PeopleError, type Mapped,
} from './people-api'

export interface ContactsConfig {
  email?: string
  push?: boolean
  pull?: boolean
  remove_on_delete?: boolean
  tag_ids?: string[]
  // sync state
  group?: string
  sync_token?: string
  pull_page?: string
  push_cursor?: { at: string; id: string } | null
  tag_cursor?: string | null
  last_synced_at?: string
  linked?: number
  /** How many contacts came in from Google (the ones carrying the Google tag). */
  from_google?: number
  pending?: boolean
}

export const BATCH = 200
/** Every contact that comes in from Google gets this tag (created on first use). */
export const GOOGLE_TAG = 'google-contact'
const PAGES_PER_STEP = 3

export type PullAction = 'skip' | 'apply-google' | 'keep-ours'

/** Who wins for a contact that is already linked and that Google reported as changed. */
export function pullDecision(a: { linkHash: string | null; googleHash: string; contactHash: string; googleUpdated: string | null; contactUpdated: string }): PullAction {
  if (a.googleHash === a.linkHash) return 'skip' // Google did not really change anything we sync
  if (a.contactHash === a.googleHash) return 'skip' // both sides already agree
  if (a.contactHash === a.linkHash) return 'apply-google' // only Google changed
  // Both changed: the most recent edit wins.
  return a.googleUpdated && Date.parse(a.googleUpdated) > Date.parse(a.contactUpdated) ? 'apply-google' : 'keep-ours'
}

interface ContactRow {
  id: string
  phone: string
  name: string | null
  email: string | null
  company: string | null
  updated_at: string
}
interface LinkRow {
  id: string
  contact_id: string | null
  resource_name: string
  etag: string | null
  content_hash: string | null
  synced_at: string
  pending_delete: boolean
}
export interface IntegrationRow {
  id: string
  account_id: string
  config: ContactsConfig | null
  secrets: string | null
}

/** A contact's synced fields. The default name (the phone number itself) counts as "no name". */
export function mappedFromContact(c: Pick<ContactRow, 'phone' | 'name' | 'email' | 'company'>): Mapped {
  const name = (c.name ?? '').trim()
  const isPhoneName = !!name && !!c.phone && normalizePhone(name) === normalizePhone(c.phone)
  return { name: isPhoneName ? '' : name, phone: c.phone ?? '', email: (c.email ?? '').trim().toLowerCase(), company: (c.company ?? '').trim() }
}

const iso = () => new Date().toISOString()

async function linksBy(db: SupabaseClient, integrationId: string, col: 'contact_id' | 'resource_name', values: string[]): Promise<Map<string, LinkRow>> {
  const out = new Map<string, LinkRow>()
  for (let i = 0; i < values.length; i += 150) {
    const { data } = await db.from('google_contact_links').select('id, contact_id, resource_name, etag, content_hash, synced_at, pending_delete').eq('integration_id', integrationId).in(col, values.slice(i, i + 150))
    for (const l of (data ?? []) as LinkRow[]) out.set(String(l[col]), l)
  }
  return out
}

// ------------------------------------------------------------------ pull

async function pull(db: SupabaseClient, integ: IntegrationRow, cfg: ContactsConfig, token: string, f: typeof fetch): Promise<{ created: number; updated: number; more: boolean }> {
  const auditUser = await resolveAuditUserId(db, integ.account_id)
  // The "google-contact" tag: looked up (or created) once per run; tagging is best effort and never stops the sync.
  let tagId: string | null | undefined
  const tagGoogle = async (contactId: string) => {
    try {
      if (tagId === undefined) {
        const r = await resolveImportTagIds(db, { accountId: integ.account_id, userId: auditUser, tagNames: [GOOGLE_TAG], canCreateTags: true })
        tagId = r.tagIdByKey.get(GOOGLE_TAG) ?? null
      }
      if (tagId) await addContactTagAndDispatch({ db, accountId: integ.account_id, contactId, tagId })
    } catch (e) {
      console.error('[google-contacts] tagging failed:', e instanceof Error ? e.message : e)
    }
  }
  let created = 0
  let updated = 0
  let pageToken = cfg.pull_page
  let more = false
  for (let page = 0; page < PAGES_PER_STEP; page++) {
    let res
    try {
      res = await listConnections(token, { pageToken, syncToken: pageToken ? undefined : cfg.sync_token }, f)
    } catch (e) {
      // The saved sync token expired (Google keeps them about a week): start over with a full read.
      if (e instanceof PeopleError && e.status === 400 && cfg.sync_token && !pageToken) {
        cfg.sync_token = undefined
        res = await listConnections(token, {}, f)
      } else throw e
    }
    const byName = await linksBy(db, integ.id, 'resource_name', res.people.map((p) => p.resourceName))
    for (const p of res.people) {
      const link = byName.get(p.resourceName)
      if (p.metadata?.deleted) {
        if (link) await db.from('google_contact_links').delete().eq('id', link.id) // unlink only
        continue
      }
      const g = mapFromGoogle(p)
      const gHash = await hashMapped(g)
      if (link?.contact_id) {
        const { data: c } = await db.from('contacts').select('id, phone, name, email, company, updated_at').eq('id', link.contact_id).eq('account_id', integ.account_id).maybeSingle()
        if (!c) {
          await db.from('google_contact_links').delete().eq('id', link.id)
          continue
        }
        const contact = c as ContactRow
        const action = pullDecision({ linkHash: link.content_hash, googleHash: gHash, contactHash: await hashMapped(mappedFromContact(contact)), googleUpdated: updateTimeOf(p), contactUpdated: contact.updated_at })
        if (action === 'apply-google') {
          await applyToContact(db, integ.account_id, contact, g)
          updated++
        }
        // 'keep-ours' leaves the link's hash alone, so the push step sends our version to Google.
        if (action !== 'keep-ours') await db.from('google_contact_links').update({ content_hash: gHash, etag: p.etag ?? link.etag, synced_at: iso() }).eq('id', link.id)
        else await db.from('google_contact_links').update({ etag: p.etag ?? link.etag }).eq('id', link.id)
        continue
      }
      if (link) continue // linked to a contact that no longer exists (marked for delete handling)
      if (!parseInternationalPhone(g.phone)) continue // a contact needs a phone number here
      try {
        const r = await findOrCreateContact(db, integ.account_id, auditUser, { phone: g.phone, name: g.name || null, email: g.email || null, company: g.company || null, leadSource: 'Google Contacts' })
        if (r.created) created++
        else await fillBlanks(db, integ.account_id, r.id, g)
        const { data: now } = await db.from('contacts').select('phone, name, email, company').eq('id', r.id).maybeSingle()
        // A matched existing contact keeps its own values: link with Google's fingerprint so the push step shares them.
        const hash = r.created && now ? await hashMapped(mappedFromContact(now as ContactRow)) : gHash
        await db.from('google_contact_links').upsert({ account_id: integ.account_id, integration_id: integ.id, contact_id: r.id, resource_name: p.resourceName, etag: p.etag ?? null, content_hash: hash, synced_at: iso() }, { onConflict: 'integration_id,resource_name' })
        await tagGoogle(r.id)
      } catch (e) {
        console.error('[google-contacts] pull create failed:', e instanceof Error ? e.message : e)
      }
    }
    pageToken = res.nextPageToken ?? undefined
    if (!pageToken) {
      if (res.nextSyncToken) cfg.sync_token = res.nextSyncToken
      break
    }
    more = true
  }
  cfg.pull_page = pageToken
  return { created, updated, more: more && !!pageToken }
}

async function applyToContact(db: SupabaseClient, accountId: string, c: ContactRow, g: Mapped): Promise<void> {
  const patch: Record<string, unknown> = {}
  if (g.name && g.name !== c.name) patch.name = g.name
  if (g.email !== (c.email ?? '').toLowerCase()) patch.email = g.email || null
  if (g.company !== (c.company ?? '')) patch.company = g.company || null
  const phone = parseInternationalPhone(g.phone)
  if (phone && normalizePhone(phone) !== normalizePhone(c.phone)) patch.phone = phone
  if (Object.keys(patch).length === 0) return
  const { error } = await db.from('contacts').update(patch).eq('id', c.id).eq('account_id', accountId)
  // A new number that belongs to another contact must not block the other changes.
  if (error && patch.phone) {
    delete patch.phone
    if (Object.keys(patch).length) await db.from('contacts').update(patch).eq('id', c.id).eq('account_id', accountId)
  }
}

/** A matched existing contact only gets what it was missing from Google. */
async function fillBlanks(db: SupabaseClient, accountId: string, id: string, g: Mapped): Promise<void> {
  const { data } = await db.from('contacts').select('phone, name, email, company').eq('id', id).eq('account_id', accountId).maybeSingle()
  if (!data) return
  const c = data as ContactRow
  const patch: Record<string, unknown> = {}
  if (g.name && !mappedFromContact(c).name) patch.name = g.name
  if (g.email && !c.email) patch.email = g.email
  if (g.company && !c.company) patch.company = g.company
  if (Object.keys(patch).length) await db.from('contacts').update(patch).eq('id', id).eq('account_id', accountId)
}

// ------------------------------------------------------------------ push

async function candidates(db: SupabaseClient, integ: IntegrationRow, cfg: ContactsConfig): Promise<{ rows: ContactRow[]; full: boolean }> {
  const cols = 'id, phone, name, email, company, updated_at'
  const seen = new Map<string, ContactRow>()
  const cur = cfg.push_cursor
  let q = db.from('contacts').select(cols).eq('account_id', integ.account_id).order('updated_at', { ascending: true }).order('id', { ascending: true }).limit(BATCH)
  if (cur) q = q.or(`updated_at.gt.${cur.at},and(updated_at.eq.${cur.at},id.gt.${cur.id})`)
  const { data } = await q
  const scan = (data ?? []) as ContactRow[]
  for (const r of scan) seen.set(r.id, r)
  if (scan.length) cfg.push_cursor = { at: scan[scan.length - 1]!.updated_at, id: scan[scan.length - 1]!.id }

  // Contacts that got a chosen tag later do not change `updated_at`, so tagged contacts are also swept by id.
  const tags = cfg.tag_ids ?? []
  if (tags.length) {
    let t = db.from('contact_tags').select('contact_id').in('tag_id', tags).order('contact_id', { ascending: true }).limit(BATCH)
    if (cfg.tag_cursor) t = t.gt('contact_id', cfg.tag_cursor)
    const { data: tagged } = await t
    const ids = [...new Set(((tagged ?? []) as { contact_id: string }[]).map((r) => r.contact_id))].filter((id) => !seen.has(id))
    cfg.tag_cursor = (tagged ?? []).length === BATCH ? ((tagged ?? []) as { contact_id: string }[]).at(-1)!.contact_id : null
    if (ids.length) {
      const { data: more } = await db.from('contacts').select(cols).eq('account_id', integ.account_id).in('id', ids)
      for (const r of (more ?? []) as ContactRow[]) seen.set(r.id, r)
    }
  }
  return { rows: [...seen.values()], full: scan.length === BATCH || (tags.length > 0 && cfg.tag_cursor !== null) }
}

async function push(db: SupabaseClient, integ: IntegrationRow, cfg: ContactsConfig, token: string, f: typeof fetch): Promise<{ created: number; updated: number; more: boolean }> {
  const { rows, full } = await candidates(db, integ, cfg)
  let list = rows
  const tags = cfg.tag_ids ?? []
  if (tags.length && list.length) {
    const { data } = await db.from('contact_tags').select('contact_id').in('contact_id', list.map((c) => c.id)).in('tag_id', tags)
    const ok = new Set(((data ?? []) as { contact_id: string }[]).map((r) => r.contact_id))
    list = list.filter((c) => ok.has(c.id))
  }
  const links = await linksBy(db, integ.id, 'contact_id', list.map((c) => c.id))
  const toCreate: { c: ContactRow; m: Mapped; hash: string }[] = []
  const toUpdate: { c: ContactRow; m: Mapped; hash: string; link: LinkRow }[] = []
  for (const c of list) {
    const m = mappedFromContact(c)
    if (!m.name && !m.phone && !m.email) continue
    const hash = await hashMapped(m)
    const link = links.get(c.id)
    if (!link) toCreate.push({ c, m, hash })
    else if (link.content_hash !== hash) toUpdate.push({ c, m, hash, link })
  }

  let created = 0
  let updated = 0
  if (toUpdate.length) {
    const fresh = await batchGet(token, toUpdate.map((u) => u.link.resource_name), f)
    const live = toUpdate.filter((u) => fresh[u.link.resource_name])
    for (const gone of toUpdate.filter((u) => !fresh[u.link.resource_name])) {
      // Deleted in Google: drop the link, and send the contact again as a new one.
      await db.from('google_contact_links').delete().eq('id', gone.link.id)
      toCreate.push({ c: gone.c, m: gone.m, hash: gone.hash })
    }
    for (let i = 0; i < live.length; i += BATCH) {
      const slice = live.slice(i, i + BATCH)
      const bodies = Object.fromEntries(slice.map((u) => [u.link.resource_name, { ...toGoogleBody(u.m), etag: fresh[u.link.resource_name]!.etag }]))
      const res = await batchUpdate(token, bodies, f)
      for (const u of slice) {
        await db.from('google_contact_links').update({ content_hash: u.hash, etag: res[u.link.resource_name]?.etag ?? null, synced_at: iso() }).eq('id', u.link.id)
        updated++
      }
    }
  }
  for (let i = 0; i < toCreate.length; i += BATCH) {
    const slice = toCreate.slice(i, i + BATCH)
    const made = await batchCreate(token, slice.map((x) => toGoogleBody(x.m)), f)
    const rows = slice.flatMap((x, k) => (made[k]?.resourceName ? [{ account_id: integ.account_id, integration_id: integ.id, contact_id: x.c.id, resource_name: made[k]!.resourceName, etag: made[k]!.etag ?? null, content_hash: x.hash, synced_at: iso(), pending_delete: false }] : []))
    if (rows.length) {
      await db.from('google_contact_links').upsert(rows, { onConflict: 'integration_id,resource_name' })
      if (cfg.group) await addToGroup(token, cfg.group, rows.map((r) => r.resource_name), f).catch((e) => console.error('[google-contacts] label failed:', e instanceof Error ? e.message : e))
      created += rows.length
    }
  }
  return { created, updated, more: full }
}

/** Contacts deleted in OgaDesk: remove them from Google when the workspace asked for that, then forget the links. */
async function removeDeleted(db: SupabaseClient, integ: IntegrationRow, cfg: ContactsConfig, token: string, f: typeof fetch): Promise<number> {
  const { data } = await db.from('google_contact_links').select('id, resource_name').eq('integration_id', integ.id).eq('pending_delete', true).limit(500)
  const rows = (data ?? []) as { id: string; resource_name: string }[]
  if (rows.length === 0) return 0
  if (cfg.remove_on_delete) await batchDelete(token, rows.map((r) => r.resource_name), f).catch((e) => { if (!(e instanceof PeopleError && e.status === 404)) throw e })
  await db.from('google_contact_links').delete().in('id', rows.map((r) => r.id))
  return cfg.remove_on_delete ? rows.length : 0
}

/** How many contacts carry the Google tag (0 when nothing has come in yet). */
async function countFromGoogle(db: SupabaseClient, accountId: string): Promise<number> {
  const { data: tag } = await db.from('tags').select('id').eq('account_id', accountId).ilike('name', GOOGLE_TAG).limit(1).maybeSingle()
  if (!tag) return 0
  const { count } = await db.from('contact_tags').select('contact_id', { count: 'exact', head: true }).eq('tag_id', tag.id as string)
  return count ?? 0
}

// ------------------------------------------------------------------ one run

export interface SyncSummary {
  pulled: { created: number; updated: number }
  pushed: { created: number; updated: number }
  removed: number
  more: boolean
}

/** Run up to `steps` rounds of pull + push for one connected Google Contacts account. Never throws: errors land on the row. */
export async function syncIntegration(db: SupabaseClient, integ: IntegrationRow, opts: { steps?: number; fetch?: typeof fetch; now?: () => number } = {}): Promise<SyncSummary | { error: string }> {
  const f = opts.fetch ?? fetch
  const nowMs = (opts.now ?? Date.now)()
  const cfg: ContactsConfig = { ...(integ.config ?? {}) }
  const total: SyncSummary = { pulled: { created: 0, updated: 0 }, pushed: { created: 0, updated: 0 }, removed: 0, more: false }
  try {
    let refresh: string | undefined
    try {
      refresh = (JSON.parse(decrypt(integ.secrets ?? '')) as { refresh_token?: string }).refresh_token
    } catch {
      refresh = undefined
    }
    const token = await calendarAccessToken(db, integ.id, refresh, f, nowMs)
    if (cfg.push !== false && !cfg.group) cfg.group = await ensureGroup(token, f)

    for (let step = 0; step < (opts.steps ?? 1); step++) {
      let more = false
      if (cfg.pull !== false) {
        const r = await pull(db, integ, cfg, token, f)
        total.pulled.created += r.created
        total.pulled.updated += r.updated
        more ||= r.more
      }
      if (cfg.push !== false) {
        const r = await push(db, integ, cfg, token, f)
        total.pushed.created += r.created
        total.pushed.updated += r.updated
        more ||= r.more
      }
      total.removed += await removeDeleted(db, integ, cfg, token, f)
      total.more = more
      if (!more) break
    }

    const { count } = await db.from('google_contact_links').select('id', { count: 'exact', head: true }).eq('integration_id', integ.id).eq('pending_delete', false)
    const next: ContactsConfig = { ...cfg, last_synced_at: new Date(nowMs).toISOString(), linked: count ?? 0, from_google: await countFromGoogle(db, integ.account_id), pending: total.more }
    await db.from('integrations').update({ config: next, status: 'connected', last_error: null, last_ok_at: new Date(nowMs).toISOString() }).eq('id', integ.id)
    return total
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Google Contacts sync failed.'
    console.error('[google-contacts] sync failed:', msg)
    // Keep the cursors we advanced (their work is done) and record the problem for the UI.
    await db.from('integrations').update({ config: { ...cfg, last_synced_at: new Date(nowMs).toISOString() }, last_error: msg.slice(0, 300), last_error_at: new Date(nowMs).toISOString(), ...(e instanceof PeopleError && e.status === 401 ? { status: 'needs_reauth' } : {}) }).eq('id', integ.id)
    return { error: msg }
  }
}

/** Cron: every connected Google Contacts account that has not synced in the last few minutes. */
export async function syncAllContacts(db: SupabaseClient, opts: { fetch?: typeof fetch; now?: () => number; limit?: number } = {}): Promise<{ ran: number; failed: number }> {
  const nowMs = (opts.now ?? Date.now)()
  const { data } = await db.from('integrations').select('id, account_id, config, secrets').eq('kind', 'google_contacts').eq('status', 'connected').limit(opts.limit ?? 25)
  let ran = 0
  let failed = 0
  for (const row of (data ?? []) as IntegrationRow[]) {
    const last = row.config?.last_synced_at ? Date.parse(row.config.last_synced_at) : 0
    if (nowMs - last < 4 * 60_000) continue
    const r = await syncIntegration(db, row, { steps: 2, fetch: opts.fetch, now: opts.now })
    ran++
    if ('error' in r) failed++
  }
  return { ran, failed }
}
