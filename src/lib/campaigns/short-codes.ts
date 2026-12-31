import { createHmac } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'

import { SITE_URL } from '@/lib/seo'

// Short links for texts, where every character is paid for. A code is ten characters made from a keyed hash of what
// it stands for: the same every time (so a retried send writes nothing new) and not guessable. The table maps it back.

export type ShortKind = 'stop' | 'link'

const ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'
export const SHORT_CODE = /^[0-9A-Za-z]{10}$/

export function shortCode(kind: ShortKind, refId: string): string {
  const hash = createHmac('sha256', process.env.ENCRYPTION_KEY ?? '').update(`short:${kind}:${refId}`).digest()
  return Array.from({ length: 10 }, (_, i) => ALPHABET[hash[i]! % ALPHABET.length]).join('')
}

// No "https://": phones still make "ogadesk.com/..." tappable.
const host = () => SITE_URL.replace(/^https?:\/\//, '').replace(/\/$/, '')

export const stopLink = (contactId: string): string => `${host()}/u/${shortCode('stop', contactId)}`
/** `index` is which of the campaign's links; the first needs no number. */
export const trackedLink = (recipientId: string, index: number): string => `${host()}/l/${shortCode('link', recipientId)}${index > 0 ? `/${index}` : ''}`

/** Saves the codes before anything is sent, so no text ever carries a link that leads nowhere. */
export async function saveShortCodes(db: SupabaseClient, rows: { kind: ShortKind; refId: string }[]): Promise<string | null> {
  if (rows.length === 0) return null
  const { error } = await db
    .from('sms_short_codes')
    .upsert(rows.map((r) => ({ code: shortCode(r.kind, r.refId), kind: r.kind, ref_id: r.refId })), { onConflict: 'code', ignoreDuplicates: true })
  return error?.message ?? null
}

export async function readShortCode(db: SupabaseClient, kind: ShortKind, code: string): Promise<string | null> {
  if (!SHORT_CODE.test(code)) return null
  const { data } = await db.from('sms_short_codes').select('ref_id').eq('code', code).eq('kind', kind).maybeSingle()
  return (data as { ref_id?: string } | null)?.ref_id ?? null
}
