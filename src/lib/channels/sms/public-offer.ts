import { supabaseAdmin } from '@/lib/flows/admin-client'

import { smsOffered } from './access'

// What the public landing page says about SMS. Everything comes from the admin console's settings and the
// country list; nothing about countries or prices is written in the page itself.

export interface SmsPublicOffer {
  /** ISO country codes SMS may be sent to. */
  countries: string[]
  /** US dollars for one text of one part, in the cheapest country. */
  usdPerText: number
  /** Free credits given when a business turns SMS on (0 = none). */
  freeOnSignup: number
}

/** Null when SMS is not offered or no country is open yet: the page then shows nothing about SMS. */
export async function smsPublicOffer(): Promise<SmsPublicOffer | null> {
  try {
    const db = supabaseAdmin()
    if (!(await smsOffered(db))) return null
    const { data } = await db.rpc('sms_public_offer')
    const o = data as { countries?: string[]; minCreditsPerPart?: number | null; usdPer1000?: number | null; freeOnSignup?: number | null } | null
    const countries = (o?.countries ?? []).filter((c) => /^[A-Z]{2}$/.test(c))
    if (countries.length === 0 || !o?.usdPer1000 || o.usdPer1000 <= 0) return null
    return { countries, usdPerText: (o.usdPer1000 / 1000) * Math.max(o.minCreditsPerPart ?? 1, 1), freeOnSignup: Math.max(o.freeOnSignup ?? 0, 0) }
  } catch {
    return null
  }
}

/** "Nigeria and Kenya" in the reader's language. */
export function countryNames(codes: string[], locale: string): string {
  let names: Intl.DisplayNames | null = null
  try {
    names = new Intl.DisplayNames([locale], { type: 'region' })
  } catch {
    /* unsupported locale: codes are shown */
  }
  const list = codes.map((c) => names?.of(c) ?? c)
  try {
    return new Intl.ListFormat(locale, { style: 'long', type: 'conjunction' }).format(list)
  } catch {
    return list.join(', ')
  }
}
