import type { SupabaseClient } from '@supabase/supabase-js'

import { EmailDomainError } from '@/lib/channels/email/domains'
import { SOCIAL, type FontKey, type SocialNetwork } from '@/lib/templates/blocks'
import { safeSrc } from '@/lib/templates/html'

import { MAX_BRAND_COLORS, type Brand } from './types'

// The workspace's brand, one row. Service-role client, account already authorised.

const HEX = /^#[0-9a-f]{6}$/i
const FONT = (v: unknown): FontKey => (v === 'serif' || v === 'mono' ? v : 'sans')
const line = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, max) : '')

/** An https address, or ''. */
export function httpsUrl(v: unknown, max = 500): string {
  const s = line(v, max)
  try {
    const u = new URL(s)
    return u.protocol === 'https:' && !u.username && !u.password ? u.toString() : ''
  } catch {
    return ''
  }
}

/** What a client (or the importer) sent as a brand, cleaned: only valid colours, https links and known fonts and networks. */
export function cleanBrand(input: unknown): Brand {
  const raw = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
  const colors = [...new Set((Array.isArray(raw.colors) ? raw.colors : []).flatMap((c) => (typeof c === 'string' && HEX.test(c) ? [c.toLowerCase()] : [])))].slice(0, MAX_BRAND_COLORS)
  const seen = new Set<string>()
  const social = (Array.isArray(raw.social) ? raw.social : []).flatMap((s: { network?: unknown; url?: unknown }) => {
    const network = s?.network as SocialNetwork
    const url = httpsUrl(s?.url)
    if (!SOCIAL.includes(network) || !url || seen.has(network)) return []
    seen.add(network)
    return [{ network, url }]
  })
  const logo = httpsUrl(raw.logoUrl)
  return { website: httpsUrl(raw.website), name: line(raw.name, 80), logoUrl: logo && safeSrc(logo) ? logo : '', colors, headingFont: FONT(raw.headingFont), bodyFont: FONT(raw.bodyFont), social }
}

interface Row { website: string; name: string; logo_url: string; colors: string[]; heading_font: string; body_font: string; social: unknown }

export async function getBrand(db: SupabaseClient, accountId: string): Promise<Brand | null> {
  const { data, error } = await db.from('email_brand').select('website, name, logo_url, colors, heading_font, body_font, social').eq('account_id', accountId).maybeSingle()
  if (error) throw new Error(`Could not read the brand: ${error.message}`)
  const r = data as Row | null
  return r ? cleanBrand({ website: r.website, name: r.name, logoUrl: r.logo_url, colors: r.colors, headingFont: r.heading_font, bodyFont: r.body_font, social: r.social }) : null
}

export async function saveBrand(db: SupabaseClient, accountId: string, input: unknown): Promise<Brand> {
  if (!input || typeof input !== 'object') throw new EmailDomainError('invalid', 400)
  const b = cleanBrand(input)
  const { error } = await db.from('email_brand').upsert({ account_id: accountId, website: b.website, name: b.name, logo_url: b.logoUrl, colors: b.colors, heading_font: b.headingFont, body_font: b.bodyFont, social: b.social, updated_at: new Date().toISOString() }, { onConflict: 'account_id' })
  if (error) throw new Error(`Could not save the brand: ${error.message}`)
  return b
}
