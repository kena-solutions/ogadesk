import { supabaseAdmin } from '@/lib/flows/admin-client'

import { smsOffered } from './access'

// What the public landing page says about SMS. Everything comes from the admin console's settings and the
// country list; nothing about countries or prices is written in the page itself.

export interface SmsPublicOffer {
  /** ISO country codes SMS may be sent to. */
  countries: string[]
  /** What one text of one part costs, in the cheapest country. */
  price: { amount: number; currency: string; converted: boolean }
  /** Free credits given when a business turns SMS on (0 = none). */
  freeOnSignup: number
}

/** Null when SMS is not offered or no country is open yet: the page then shows nothing about SMS. */
export async function smsPublicOffer(currency: string): Promise<SmsPublicOffer | null> {
  try {
    const db = supabaseAdmin()
    if (!(await smsOffered(db))) return null
    const { data } = await db.rpc('sms_public_offer')
    const o = data as { countries?: string[]; minCreditsPerPart?: number | null; freeOnSignup?: number | null } | null
    const countries = (o?.countries ?? []).filter((c) => /^[A-Z]{2}$/.test(c))
    if (countries.length === 0) return null
    // The same quote checkout charges: a country's own price in its currency, else the default price converted.
    const quote = async (c: string) => (await db.rpc('sms_credit_quote', { p_credits: 1000, p_currency: c })).data as { amount?: number; currency?: string; baseCurrency?: string } | null
    const q = (await quote(currency)) ?? (await quote('USD')) // no exchange rate for the reader's currency
    if (!q?.currency || !q.amount || q.amount <= 0) return null
    const price = { amount: (Number(q.amount) / 1000) * Math.max(o?.minCreditsPerPart ?? 1, 1), currency: q.currency, converted: q.currency !== q.baseCurrency }
    return { countries, price, freeOnSignup: Math.max(o?.freeOnSignup ?? 0, 0) }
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
