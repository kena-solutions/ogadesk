// Disconnecting Google Contacts, with two optional clean-ups the admin ticks in a confirmation dialog (both off by default):
//   deleteOgadeskContacts  delete the OgaDesk contacts that were CREATED from THIS Google account's contacts (a contact that
//                          already existed here and merely matched a Google one, or came from another connected
//                          Google account, is never deleted)
//   deleteGoogleContacts   delete the Google contacts that OgaDesk created from its own contacts, and the "OgaDesk" label
//                          (a contact that already lived in the person's Google account is never deleted)
// Nothing is removed until Google has accepted its part; if that fails the connection is put back as it was.

import type { SupabaseClient } from '@supabase/supabase-js'

import { calendarAccessToken } from '@/lib/ai/tools/executors/google-calendar'
import { decrypt } from '@/lib/whatsapp/encryption'
import { batchDelete, deleteGroup, PeopleError } from './people-api'
import type { IntegrationRow } from './sync'

/** Contacts the sync created from Google contacts carry this lead source (see `findOrCreateContact` in the pull). */
export const GOOGLE_LEAD_SOURCE = 'Google Contacts'
const DELETE_CHUNK = 100

export interface DisconnectPreview {
  /** OgaDesk contacts that were created from Google contacts. */
  fromGoogle: number
  /** Google contacts OgaDesk created from its own contacts. */
  sentToGoogle: number
}

/** The contacts this Google account brought in: linked through it, and created by the sync (not merely matched). */
async function createdFromThisAccount(db: SupabaseClient, integ: IntegrationRow): Promise<string[]> {
  const linked: string[] = []
  for (let offset = 0; ; offset += 1000) {
    const { data } = await db.from('google_contact_links').select('contact_id').eq('integration_id', integ.id).eq('origin', 'google').order('id', { ascending: true }).range(offset, offset + 999)
    const rows = (data ?? []) as { contact_id: string | null }[]
    linked.push(...rows.map((r) => r.contact_id).filter((id): id is string => !!id))
    if (rows.length < 1000) break
  }
  const created: string[] = []
  for (let i = 0; i < linked.length; i += 150) {
    const { data } = await db.from('contacts').select('id').eq('account_id', integ.account_id).eq('lead_source', GOOGLE_LEAD_SOURCE).in('id', linked.slice(i, i + 150))
    created.push(...((data ?? []) as { id: string }[]).map((r) => r.id))
  }
  return created
}

export async function previewDisconnect(db: SupabaseClient, integ: IntegrationRow): Promise<DisconnectPreview> {
  const [created, b] = await Promise.all([
    createdFromThisAccount(db, integ),
    db.from('google_contact_links').select('id', { count: 'exact', head: true }).eq('integration_id', integ.id).eq('origin', 'ogadesk'),
  ])
  return { fromGoogle: created.length, sentToGoogle: b.count ?? 0 }
}

export type DisconnectResult = { ok: true; deletedHere: number; deletedInGoogle: number } | { ok: false; error: string }

export async function disconnectGoogleContacts(
  db: SupabaseClient,
  integ: IntegrationRow & { status?: string },
  opts: { deleteOgadeskContacts: boolean; deleteGoogleContacts: boolean },
  deps: { fetch?: typeof fetch; now?: () => number } = {},
): Promise<DisconnectResult> {
  const f = deps.fetch ?? fetch
  const previous = integ.status ?? 'connected'
  // Stop the 5-minute sync from touching anything while this runs.
  await db.from('integrations').update({ status: 'disabled' }).eq('id', integ.id)
  const restore = () => db.from('integrations').update({ status: previous }).eq('id', integ.id)

  let deletedInGoogle = 0
  let deletedHere = 0
  try {
    if (opts.deleteGoogleContacts) {
      let refresh: string | undefined
      try {
        refresh = (JSON.parse(decrypt(integ.secrets ?? '')) as { refresh_token?: string }).refresh_token
      } catch {
        refresh = undefined
      }
      const token = await calendarAccessToken(db, integ.id, refresh, f, (deps.now ?? Date.now)())
      const names: string[] = []
      for (let offset = 0; ; offset += 1000) {
        const { data } = await db.from('google_contact_links').select('resource_name').eq('integration_id', integ.id).eq('origin', 'ogadesk').order('id', { ascending: true }).range(offset, offset + 999)
        const rows = (data ?? []) as { resource_name: string }[]
        names.push(...rows.map((r) => r.resource_name))
        if (rows.length < 1000) break
      }
      for (let i = 0; i < names.length; i += 500) {
        const part = names.slice(i, i + 500)
        try {
          await batchDelete(token, part, f)
          deletedInGoogle += part.length
        } catch (e) {
          // Some of them were already deleted in Google: that is the result we wanted.
          if (!(e instanceof PeopleError && e.status === 404)) throw e
        }
      }
      const group = (integ.config as { group?: string } | null)?.group
      if (group) await deleteGroup(token, group, f).catch((e) => console.error('[google-contacts] label not removed:', e instanceof Error ? e.message : e))
    }

    if (opts.deleteOgadeskContacts) {
      const all = await createdFromThisAccount(db, integ)
      for (let i = 0; i < all.length; i += DELETE_CHUNK) {
        const ids = all.slice(i, i + DELETE_CHUNK)
        const { error } = await db.from('contacts').delete().eq('account_id', integ.account_id).eq('lead_source', GOOGLE_LEAD_SOURCE).in('id', ids)
        if (error) throw new Error(error.message)
        deletedHere += ids.length
      }
    }

    const { error } = await db.from('integrations').delete().eq('id', integ.id).eq('account_id', integ.account_id)
    if (error) throw new Error(error.message)
    return { ok: true, deletedHere, deletedInGoogle }
  } catch (e) {
    await restore()
    const msg = e instanceof Error ? e.message : 'Could not disconnect.'
    console.error('[google-contacts] disconnect failed:', msg)
    return { ok: false, error: msg }
  }
}
