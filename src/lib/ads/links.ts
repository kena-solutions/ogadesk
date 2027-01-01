import type { SupabaseClient } from '@supabase/supabase-js'

import { decrypt, encrypt } from '@/lib/whatsapp/encryption'
import type { AdAccount } from './connect'

// The Page → ad account pairs of one Meta Ads connection (meta_ad_links). A Page has one ad account; several Pages
// may share one. Only Pages and ad accounts the sign-in granted can be paired.

export interface LinkInput {
  page_id: string
  ad_account_id: string
}

export interface AdLink extends LinkInput {
  page_name: string
  ad_account_name: string
  currency: string | null
  last_error: string | null
}

export class LinkError extends Error {}

const PAIR_COLUMNS = 'integration_id,page_id,ad_account_id'
const pairKey = (l: LinkInput) => `${l.page_id}:${l.ad_account_id}`

interface Connection {
  id: string
  account_id: string
  config: { accounts?: AdAccount[]; pages?: { id: string; name: string }[]; ad_account_id?: string | null }
  secrets: string | null
}

export async function listLinks(db: SupabaseClient, integrationId: string): Promise<AdLink[]> {
  const { data } = await db
    .from('meta_ad_links')
    .select('page_id, page_name, ad_account_id, ad_account_name, currency, last_error')
    .eq('integration_id', integrationId)
    .order('page_name')
  return (data ?? []) as AdLink[]
}

function pageTokens(secrets: string | null): Record<string, string> {
  try {
    return (JSON.parse(decrypt(secrets ?? '')) as { page_tokens?: Record<string, string> }).page_tokens ?? {}
  } catch {
    return {}
  }
}

/** Checks the pairs against what was granted and turns them into rows. Throws LinkError. */
export function buildLinkRows(conn: Connection, input: LinkInput[]) {
  const tokens = pageTokens(conn.secrets)
  const seen = new Set<string>()
  return input.map(({ page_id, ad_account_id }) => {
    const page = conn.config.pages?.find((p) => p.id === page_id)
    const account = conn.config.accounts?.find((a) => a.id === ad_account_id)
    if (!page || !account) throw new LinkError('That Page or ad account was not shared with us.')
    if (seen.has(page_id)) throw new LinkError('Each Page can be connected once.')
    seen.add(page_id)
    return {
      account_id: conn.account_id,
      integration_id: conn.id,
      page_id,
      page_name: page.name,
      page_token: tokens[page_id] ? encrypt(tokens[page_id]) : null,
      ad_account_id,
      ad_account_name: account.name,
      currency: account.currency,
      last_error: null,
    }
  })
}

/**
 * Makes `input` the connection's whole list of pairs. Spend of ad accounts no longer paired is deleted.
 * Returns the pairs that are new (for the "connected" email).
 */
export async function saveLinks(db: SupabaseClient, conn: Connection, input: LinkInput[]): Promise<{ added: AdLink[] }> {
  const rows = buildLinkRows(conn, input)
  const before = await listLinks(db, conn.id)

  // Removals first: a Page that switches ad account must free its old row before the new one goes in.
  const kept = new Set(rows.map(pairKey))
  for (const l of before.filter((l) => !kept.has(pairKey(l)))) {
    await db.from('meta_ad_links').delete().eq('integration_id', conn.id).eq('page_id', l.page_id).eq('ad_account_id', l.ad_account_id)
  }
  if (rows.length) {
    const { error } = await db.from('meta_ad_links').upsert(rows, { onConflict: PAIR_COLUMNS })
    if (error) throw new Error(`Could not save the Pages: ${error.message}`)
  }

  const used = new Set(rows.map((r) => r.ad_account_id))
  // A connection made before pairs existed reported on one account; its rows carry no ad_account_id.
  const legacy = before.length === 0 ? conn.config.ad_account_id : null
  const dropped = [...new Set(before.map((l) => l.ad_account_id))].filter((id) => !used.has(id))
  if (dropped.length) await db.from('ad_spend_daily').delete().eq('integration_id', conn.id).in('ad_account_id', dropped)
  if (legacy && !used.has(legacy)) await db.from('ad_spend_daily').delete().eq('integration_id', conn.id).is('ad_account_id', null)
  if (conn.config.ad_account_id) await db.from('integrations').update({ config: { ...conn.config, ad_account_id: null } }).eq('id', conn.id)

  const had = new Set(before.map(pairKey))
  return { added: rows.filter((r) => !had.has(pairKey(r))) }
}

/** After a reconnect: drop pairs that are no longer granted and give the rest their fresh Page tokens. Spend history stays. */
export async function refreshLinks(db: SupabaseClient, conn: Connection): Promise<number> {
  const links = await listLinks(db, conn.id)
  const granted = links.filter((l) => conn.config.pages?.some((p) => p.id === l.page_id) && conn.config.accounts?.some((a) => a.id === l.ad_account_id))
  const gone = links.filter((l) => !granted.includes(l)).map((l) => l.page_id)
  if (gone.length) await db.from('meta_ad_links').delete().eq('integration_id', conn.id).in('page_id', gone)
  if (granted.length) await db.from('meta_ad_links').upsert(buildLinkRows(conn, granted), { onConflict: PAIR_COLUMNS })
  return granted.length
}
