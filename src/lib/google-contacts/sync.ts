// Two-way sync between a workspace's contacts and one connected Google account (People API).
//
//   pull  Google → OgaDesk: what changed in Google since the last run (People "sync token"). New Google contacts with a
//         phone number become OgaDesk contacts (same de-dup as every other way a contact is created) and get the
//         "google-contact" tag; edits update the linked contact. A contact deleted in Google is only unlinked.
//   push  OgaDesk → Google: new and edited contacts (optionally only those with chosen tags) go to Google inside an
//         "OgaDesk" label. A contact deleted here is removed from Google only when the workspace switched that on.
//
// Each link remembers a fingerprint of the synced fields (name, phone, email, company). A change counts only when the
// fingerprint differs, so the two sides never ping-pong. When both sides changed, the most recent edit wins.
//
// The Worker's cron may be cut off about 30 seconds after it starts, so a run is a series of small units (one Google
// page, one push batch) with a time budget, and progress (cursors, counts) is saved after EVERY unit. A run that is
// cut off, or ends because its time is up, simply continues from where it stopped on the next one.

import type { SupabaseClient } from '@supabase/supabase-js'

import { calendarAccessToken } from '@/lib/ai/tools/executors/google-calendar'
import { resolveAuditUserId, findOrCreateContact } from '@/lib/api/v1/contacts'
import { resolveImportTagIds } from '@/lib/contacts/resolve-import-tags'
import { normalizePhone, parseInternationalPhone } from '@/lib/whatsapp/phone-utils'
import { decrypt } from '@/lib/whatsapp/encryption'
import {
  addToGroup, batchCreate, batchDelete, batchGet, batchUpdate, ensureGroup, hashMapped, listConnections, mapFromGoogle, toGoogleBody, updateTimeOf,
  PeopleError, type GPerson, type Mapped,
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
  tag_backfilled?: boolean
  email_tag_backfilled?: boolean
  // what the page shows
  last_synced_at?: string
  /** Contacts linked to a Google contact (in Google). */
  linked?: number
  /** Contacts that came in from Google (carry the Google tag). */
  from_google?: number
  /** A full read of the Google account is under way: how many people it holds and how many are done. */
  pull_full?: boolean
  google_total?: number
  pull_done?: number
  /** OgaDesk contacts that will be sent (only known when no tag filter is set). */
  send_total?: number
  pending?: boolean
}

export const BATCH = 100
/** Every contact that comes in from Google gets this tag (created on first use). */
export const GOOGLE_TAG = 'google-contact'
/** Contacts from a given Google account also carry this tag, so they are easy to tell apart when several are connected. */
export const emailTagName = (email: string) => `google:${email.trim().toLowerCase()}`
/** A cron run stops starting new units after this long (the Worker may be cut off at about 30 s). */
export const CRON_BUDGET_MS = 12_000
/** "Sync now" can take longer: an admin is waiting on a normal request. */
export const MANUAL_BUDGET_MS = 35_000
const CONCURRENCY = 5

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
export interface LinkRow {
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

/** Run `fn` over `items`, a few at a time. */
async function eachLimited<T>(items: T[], fn: (item: T) => Promise<void>): Promise<void> {
  for (let i = 0; i < items.length; i += CONCURRENCY) await Promise.all(items.slice(i, i + CONCURRENCY).map(fn))
}

const chunks = <T>(list: T[], n: number): T[][] => Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, (i + 1) * n))

async function linksBy(db: SupabaseClient, integrationId: string, col: 'contact_id' | 'resource_name', values: string[]): Promise<Map<string, LinkRow>> {
  const out = new Map<string, LinkRow>()
  for (const part of chunks(values, 150)) {
    const { data } = await db.from('google_contact_links').select('id, contact_id, resource_name, etag, content_hash, synced_at, pending_delete').eq('integration_id', integrationId).in(col, part)
    for (const l of (data ?? []) as LinkRow[]) out.set(String(l[col]), l)
  }
  return out
}

function linkRow(integ: IntegrationRow, l: { id?: string; contact_id: string | null; resource_name: string; etag: string | null; content_hash: string | null; origin?: 'google' | 'ogadesk' }) {
  return { ...(l.id ? { id: l.id } : {}), ...(l.origin ? { origin: l.origin } : {}), account_id: integ.account_id, integration_id: integ.id, contact_id: l.contact_id, resource_name: l.resource_name, etag: l.etag, content_hash: l.content_hash, synced_at: iso(), pending_delete: false }
}

// ------------------------------------------------------------------ pull

export interface PullPlan {
  /** Links whose Google contact was deleted there (the OgaDesk contact is kept). */
  unlink: string[]
  /** Linked contacts: keep the link up to date, and change the contact when Google won. */
  linked: { link: LinkRow; contact: ContactRow; g: Mapped; hash: string; etag: string | null; apply: boolean; keepOurs: boolean }[]
  /** Google contacts with a phone number that have no link yet. */
  create: { person: GPerson; g: Mapped; hash: string }[]
}

/** Decide what a page of Google contacts means for us. Pure: the caller does the writing. */
export async function planPull(people: GPerson[], links: Map<string, LinkRow>, contacts: Map<string, ContactRow>): Promise<PullPlan> {
  const plan: PullPlan = { unlink: [], linked: [], create: [] }
  for (const p of people) {
    const link = links.get(p.resourceName)
    if (p.metadata?.deleted) {
      if (link) plan.unlink.push(link.id)
      continue
    }
    const g = mapFromGoogle(p)
    const hash = await hashMapped(g)
    if (link?.contact_id) {
      const contact = contacts.get(link.contact_id)
      if (!contact) {
        plan.unlink.push(link.id)
        continue
      }
      const action = pullDecision({ linkHash: link.content_hash, googleHash: hash, contactHash: await hashMapped(mappedFromContact(contact)), googleUpdated: updateTimeOf(p), contactUpdated: contact.updated_at })
      plan.linked.push({ link, contact, g, hash, etag: p.etag ?? link.etag, apply: action === 'apply-google', keepOurs: action === 'keep-ours' })
      continue
    }
    if (link) continue // its contact was deleted here: handled with the delete markers
    if (!parseInternationalPhone(g.phone)) continue // a contact needs a phone number here
    plan.create.push({ person: p, g, hash })
  }
  return plan
}

interface Tagger {
  /** True when every contact now carries the tags (by default "google-contact" and the account's own email tag). */
  tag(contactIds: string[], names?: string[]): Promise<boolean>
}

/** The "google-contact" tag: looked up (or created) once, then added to many contacts in one write. Best effort. */
function makeTagger(db: SupabaseClient, accountId: string, auditUser: () => Promise<string>, email?: string): Tagger {
  const defaults = [GOOGLE_TAG, ...(email ? [emailTagName(email)] : [])]
  const ids = new Map<string, string | null>()
  return {
    async tag(contactIds, names = defaults) {
      if (contactIds.length === 0) return true
      let ok = true
      try {
        const missing = names.filter((n) => !ids.has(n.toLowerCase()))
        if (missing.length) {
          const r = await resolveImportTagIds(db, { accountId, userId: await auditUser(), tagNames: missing, canCreateTags: true })
          for (const n of missing) ids.set(n.toLowerCase(), r.tagIdByKey.get(n.trim().toLowerCase()) ?? null)
        }
        for (const name of names) {
          const tagId = ids.get(name.toLowerCase())
          if (!tagId) {
            ok = false
            continue
          }
          for (const part of chunks(contactIds, 500)) {
            const { error } = await db.from('contact_tags').upsert(part.map((contact_id) => ({ contact_id, tag_id: tagId })), { onConflict: 'contact_id,tag_id', ignoreDuplicates: true })
            if (error) {
              console.error('[google-contacts] tagging failed:', error.message)
              ok = false
            }
          }
        }
      } catch (e) {
        console.error('[google-contacts] tagging failed:', e instanceof Error ? e.message : e)
        ok = false
      }
      return ok
    },
  }
}

async function pullPage(db: SupabaseClient, integ: IntegrationRow, cfg: ContactsConfig, token: string, tagger: Tagger, auditUser: () => Promise<string>, f: typeof fetch): Promise<{ created: number; updated: number; more: boolean }> {
  let pageToken = cfg.pull_page
  let res
  try {
    res = await listConnections(token, { pageToken, syncToken: pageToken ? undefined : cfg.sync_token }, f)
  } catch (e) {
    // The saved sync token expired (Google keeps them about a week): start over with a full read.
    if (e instanceof PeopleError && e.status === 400 && cfg.sync_token && !pageToken) {
      cfg.sync_token = undefined
      pageToken = undefined
      res = await listConnections(token, {}, f)
    } else throw e
  }
  if (!pageToken && !cfg.sync_token) {
    // First page of a full read: start the progress count.
    cfg.pull_full = true
    cfg.pull_done = 0
  }
  if (cfg.pull_full) {
    if (res.total !== null) cfg.google_total = res.total
    cfg.pull_done = (cfg.pull_done ?? 0) + res.people.length
  }

  const links = await linksBy(db, integ.id, 'resource_name', res.people.map((p) => p.resourceName))
  const contactIds = [...links.values()].map((l) => l.contact_id).filter((id): id is string => !!id)
  const contacts = new Map<string, ContactRow>()
  for (const part of chunks(contactIds, 150)) {
    const { data } = await db.from('contacts').select('id, phone, name, email, company, updated_at').eq('account_id', integ.account_id).in('id', part)
    for (const c of (data ?? []) as ContactRow[]) contacts.set(c.id, c)
  }
  const plan = await planPull(res.people, links, contacts)

  if (plan.unlink.length) await db.from('google_contact_links').delete().in('id', plan.unlink)

  let updated = 0
  await eachLimited(plan.linked.filter((x) => x.apply), async (x) => {
    await applyToContact(db, integ.account_id, x.contact, x.g)
    updated++
  })
  const linkRows = plan.linked
    // 'keep-ours' leaves the link's fingerprint alone, so the push step sends our version to Google.
    .map((x) => linkRow(integ, { id: x.link.id, contact_id: x.link.contact_id, resource_name: x.link.resource_name, etag: x.etag, content_hash: x.keepOurs ? x.link.content_hash : x.hash }))
  if (linkRows.length) await db.from('google_contact_links').upsert(linkRows, { onConflict: 'id' })

  let created = 0
  const newLinks: ReturnType<typeof linkRow>[] = []
  const taggedIds: string[] = []
  await eachLimited(plan.create, async ({ person, g, hash }) => {
    try {
      const r = await findOrCreateContact(db, integ.account_id, await auditUser(), { phone: g.phone, name: g.name || null, email: g.email || null, company: g.company || null, leadSource: 'Google Contacts' })
      if (r.created) created++
      else await fillBlanks(db, integ.account_id, r.id, g)
      // A matched existing contact keeps its own values: the link carries Google's fingerprint, so the push step shares ours.
      newLinks.push(linkRow(integ, { contact_id: r.id, resource_name: person.resourceName, etag: person.etag ?? null, content_hash: hash, origin: 'google' }))
      taggedIds.push(r.id)
    } catch (e) {
      console.error('[google-contacts] pull create failed:', e instanceof Error ? e.message : e)
    }
  })
  if (newLinks.length) await db.from('google_contact_links').upsert(newLinks, { onConflict: 'integration_id,resource_name' })
  await tagger.tag(taggedIds)

  pageToken = res.nextPageToken ?? undefined
  cfg.pull_page = pageToken
  if (!pageToken) {
    if (res.nextSyncToken) cfg.sync_token = res.nextSyncToken
    cfg.pull_full = false
  }
  return { created, updated, more: !!pageToken }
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

/** Contacts that came in from Google before the tag existed get it once (no automations are triggered for this). */
async function backfillTag(db: SupabaseClient, integ: IntegrationRow, cfg: ContactsConfig, tagger: Tagger): Promise<void> {
  let all = true
  for (let offset = 0; ; offset += 1000) {
    const { data } = await db.from('contacts').select('id').eq('account_id', integ.account_id).eq('lead_source', 'Google Contacts').order('id', { ascending: true }).range(offset, offset + 999)
    const ids = ((data ?? []) as { id: string }[]).map((r) => r.id)
    all = (await tagger.tag(ids)) && all
    if (ids.length < 1000) break
  }
  // Only mark it done when every contact got the tag; otherwise the next run tries again.
  if (all) cfg.tag_backfilled = true
}

/** Contacts already linked to this Google account get its email tag once (the "google-contact" tag is not repeated). */
async function backfillEmailTag(db: SupabaseClient, integ: IntegrationRow, cfg: ContactsConfig, tagger: Tagger): Promise<void> {
  if (!cfg.email) {
    cfg.email_tag_backfilled = true
    return
  }
  let all = true
  for (let offset = 0; ; offset += 1000) {
    const { data } = await db.from('google_contact_links').select('contact_id').eq('integration_id', integ.id).eq('origin', 'google').order('id', { ascending: true }).range(offset, offset + 999)
    const rows = (data ?? []) as { contact_id: string | null }[]
    all = (await tagger.tag(rows.map((r) => r.contact_id).filter((id): id is string => !!id), [emailTagName(cfg.email)])) && all
    if (rows.length < 1000) break
  }
  if (all) cfg.email_tag_backfilled = true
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

export interface PushPlan {
  create: { c: ContactRow; m: Mapped; hash: string }[]
  update: { c: ContactRow; m: Mapped; hash: string; link: LinkRow }[]
}

/** Which of these contacts are new to Google and which changed since they were sent. Pure. */
export async function planPush(rows: ContactRow[], links: Map<string, LinkRow>): Promise<PushPlan> {
  const plan: PushPlan = { create: [], update: [] }
  for (const c of rows) {
    const m = mappedFromContact(c)
    if (!m.name && !m.phone && !m.email) continue
    const hash = await hashMapped(m)
    const link = links.get(c.id)
    if (!link) plan.create.push({ c, m, hash })
    else if (link.content_hash !== hash) plan.update.push({ c, m, hash, link })
  }
  return plan
}

async function pushBatch(db: SupabaseClient, integ: IntegrationRow, cfg: ContactsConfig, token: string, f: typeof fetch): Promise<{ created: number; updated: number; more: boolean }> {
  const { rows, full } = await candidates(db, integ, cfg)
  let list = rows
  const tags = cfg.tag_ids ?? []
  if (tags.length && list.length) {
    const { data } = await db.from('contact_tags').select('contact_id').in('contact_id', list.map((c) => c.id)).in('tag_id', tags)
    const ok = new Set(((data ?? []) as { contact_id: string }[]).map((r) => r.contact_id))
    list = list.filter((c) => ok.has(c.id))
  }
  const links = await linksBy(db, integ.id, 'contact_id', list.map((c) => c.id))
  const plan = await planPush(list, links)

  let created = 0
  let updated = 0
  if (plan.update.length) {
    const fresh = await batchGet(token, plan.update.map((u) => u.link.resource_name), f)
    const live = plan.update.filter((u) => fresh[u.link.resource_name])
    for (const gone of plan.update.filter((u) => !fresh[u.link.resource_name])) {
      // Deleted in Google: drop the link, and send the contact again as a new one.
      await db.from('google_contact_links').delete().eq('id', gone.link.id)
      plan.create.push({ c: gone.c, m: gone.m, hash: gone.hash })
    }
    for (const slice of chunks(live, BATCH)) {
      const bodies = Object.fromEntries(slice.map((u) => [u.link.resource_name, { ...toGoogleBody(u.m), etag: fresh[u.link.resource_name]!.etag }]))
      const res = await batchUpdate(token, bodies, f)
      await db.from('google_contact_links').upsert(slice.map((u) => linkRow(integ, { id: u.link.id, contact_id: u.link.contact_id, resource_name: u.link.resource_name, etag: res[u.link.resource_name]?.etag ?? null, content_hash: u.hash })), { onConflict: 'id' })
      updated += slice.length
    }
  }
  for (const slice of chunks(plan.create, BATCH)) {
    const made = await batchCreate(token, slice.map((x) => toGoogleBody(x.m)), f)
    const rowsOut = slice.flatMap((x, k) => (made[k]?.resourceName ? [linkRow(integ, { contact_id: x.c.id, resource_name: made[k]!.resourceName, etag: made[k]!.etag ?? null, content_hash: x.hash, origin: 'ogadesk' })] : []))
    if (rowsOut.length) {
      await db.from('google_contact_links').upsert(rowsOut, { onConflict: 'integration_id,resource_name' })
      if (cfg.group) await addToGroup(token, cfg.group, rowsOut.map((r) => r.resource_name), f).catch((e) => console.error('[google-contacts] label failed:', e instanceof Error ? e.message : e))
      created += rowsOut.length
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

// ------------------------------------------------------------------ progress

/** The numbers the page shows: linked, came from Google, and how many will be sent. */
async function progress(db: SupabaseClient, integ: IntegrationRow, cfg: ContactsConfig): Promise<Pick<ContactsConfig, 'linked' | 'from_google' | 'send_total'>> {
  const [{ count: linked }, tag, sendTotal] = await Promise.all([
    db.from('google_contact_links').select('id', { count: 'exact', head: true }).eq('integration_id', integ.id).eq('pending_delete', false),
    db.from('tags').select('id').eq('account_id', integ.account_id).ilike('name', GOOGLE_TAG).limit(1).maybeSingle(),
    (cfg.tag_ids ?? []).length === 0 && cfg.push !== false ? db.from('contacts').select('id', { count: 'exact', head: true }).eq('account_id', integ.account_id) : Promise.resolve(null),
  ])
  let fromGoogle = 0
  if (tag.data) {
    const { count } = await db.from('contact_tags').select('contact_id', { count: 'exact', head: true }).eq('tag_id', tag.data.id as string)
    fromGoogle = count ?? 0
  }
  return { linked: linked ?? 0, from_google: fromGoogle, send_total: sendTotal ? (sendTotal.count ?? undefined) : undefined }
}

// ------------------------------------------------------------------ one run

export interface SyncSummary {
  pulled: { created: number; updated: number }
  pushed: { created: number; updated: number }
  removed: number
  more: boolean
}

/**
 * Run pull and push units until nothing is left or the time budget is used. Progress is saved after every unit, so a run
 * that is cut off loses nothing. Never throws: errors land on the row.
 */
export async function syncIntegration(db: SupabaseClient, integ: IntegrationRow, opts: { budgetMs?: number; fetch?: typeof fetch; now?: () => number } = {}): Promise<SyncSummary | { error: string }> {
  const f = opts.fetch ?? fetch
  const clock = opts.now ?? Date.now
  const started = clock()
  const hasTime = () => clock() - started < (opts.budgetMs ?? CRON_BUDGET_MS)
  const cfg: ContactsConfig = { ...(integ.config ?? {}) }
  const total: SyncSummary = { pulled: { created: 0, updated: 0 }, pushed: { created: 0, updated: 0 }, removed: 0, more: false }

  let audit: Promise<string> | null = null
  const auditUser = () => (audit ??= resolveAuditUserId(db, integ.account_id))
  const tagger = makeTagger(db, integ.account_id, auditUser, cfg.email)

  const save = async (extra: Record<string, unknown> = {}) => {
    const next: ContactsConfig = { ...cfg, ...(await progress(db, integ, cfg)), last_synced_at: new Date(clock()).toISOString(), pending: total.more }
    const { error } = await db.from('integrations').update({ config: next, ...extra }).eq('id', integ.id)
    if (error) console.error('[google-contacts] could not save progress:', error.message)
  }

  try {
    let refresh: string | undefined
    try {
      refresh = (JSON.parse(decrypt(integ.secrets ?? '')) as { refresh_token?: string }).refresh_token
    } catch {
      refresh = undefined
    }
    const token = await calendarAccessToken(db, integ.id, refresh, f, clock())
    if (cfg.push !== false && !cfg.group) cfg.group = await ensureGroup(token, f)
    if (cfg.pull !== false && !cfg.tag_backfilled) await backfillTag(db, integ, cfg, tagger)
    if (cfg.pull !== false && !cfg.email_tag_backfilled) await backfillEmailTag(db, integ, cfg, tagger)

    let more = false
    do {
      more = false
      if (cfg.pull !== false) {
        const r = await pullPage(db, integ, cfg, token, tagger, auditUser, f)
        total.pulled.created += r.created
        total.pulled.updated += r.updated
        more ||= r.more
        total.more = more
        await save()
      }
      if (cfg.push !== false && hasTime()) {
        const r = await pushBatch(db, integ, cfg, token, f)
        total.pushed.created += r.created
        total.pushed.updated += r.updated
        more ||= r.more
        total.more = more
        await save()
      }
      total.removed += await removeDeleted(db, integ, cfg, token, f)
    } while (more && hasTime())

    total.more = more
    await save({ status: 'connected', last_error: null, last_ok_at: new Date(clock()).toISOString() })
    return total
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Google Contacts sync failed.'
    console.error('[google-contacts] sync failed:', msg)
    // Keep the cursors we advanced (their work is done) and record the problem for the page.
    await save({ last_error: msg.slice(0, 300), last_error_at: new Date(clock()).toISOString(), ...(e instanceof PeopleError && e.status === 401 ? { status: 'needs_reauth' } : {}) })
    return { error: msg }
  }
}

/** Cron: every connected Google Contacts account that has not synced in the last few minutes, within one time budget. */
export async function syncAllContacts(db: SupabaseClient, opts: { fetch?: typeof fetch; now?: () => number; limit?: number; budgetMs?: number } = {}): Promise<{ ran: number; failed: number; pending: number }> {
  const clock = opts.now ?? Date.now
  const started = clock()
  const budget = opts.budgetMs ?? CRON_BUDGET_MS
  const { data } = await db.from('integrations').select('id, account_id, config, secrets').eq('kind', 'google_contacts').eq('status', 'connected').limit(opts.limit ?? 25)
  let ran = 0
  let failed = 0
  let pending = 0
  for (const row of (data ?? []) as IntegrationRow[]) {
    const left = budget - (clock() - started)
    if (left < 1000) break
    // A run that stopped for lack of time is "pending": it goes again at once on the next tick, not after a rest.
    const last = row.config?.last_synced_at ? Date.parse(row.config.last_synced_at) : 0
    if (!row.config?.pending && clock() - last < 4 * 60_000) continue
    const r = await syncIntegration(db, row, { budgetMs: left, fetch: opts.fetch, now: opts.now })
    ran++
    if ('error' in r) failed++
    else if (r.more) pending++
  }
  return { ran, failed, pending }
}
