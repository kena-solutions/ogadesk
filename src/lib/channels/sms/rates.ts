import type { SupabaseClient } from '@supabase/supabase-js'

import { TtlCache } from '@/lib/ttl-cache'
import { isValidE164 } from '@/lib/whatsapp/phone-utils'

// Where SMS may be sent and what a message part costs, by dialling code. The platform admin edits the table
// (sms_country_rates); adding a country needs no deploy.

export interface CountryRate {
  country: string
  dial_code: string
  credits_per_part: number
  cost_usd_per_part: number | null
  allowed: boolean
}

/** A stored phone number as E.164 with "+", or null when it cannot be one. WhatsApp contacts are often stored without the "+". */
export function smsNumber(phone: string | null | undefined): string | null {
  const digits = (phone ?? '').replace(/[\s().-]/g, '').replace(/^\+/, '')
  return /^\d+$/.test(digits) && isValidE164(digits) ? `+${digits}` : null
}

const ratesCache = new TtlCache<CountryRate[]>(60_000)

/** The SMS countries. Kept for a minute: every SMS screen and send asks, and the admin console says changes take up to a minute. */
export async function loadRates(db: SupabaseClient): Promise<CountryRate[]> {
  return ratesCache.get('all', async () => {
    const { data, error } = await db.from('sms_country_rates').select('country, dial_code, credits_per_part, cost_usd_per_part, allowed')
    if (error) throw new Error(`Could not read the SMS countries: ${error.message}`)
    return (data ?? []) as CountryRate[]
  })
}

/** The country a number belongs to: the longest dialling code it starts with. Null = no country on the list. */
export function rateFor(rates: CountryRate[], e164: string): CountryRate | null {
  const digits = e164.replace(/^\+/, '')
  let best: CountryRate | null = null
  for (const r of rates) if (digits.startsWith(r.dial_code) && (!best || r.dial_code.length > best.dial_code.length)) best = r
  return best
}

export type SmsSkip = 'invalid_number' | 'country' | null

/** Why this person's number cannot be texted at all (before looking at credits), or null. */
export function smsSkip(phone: string | null | undefined, rates: CountryRate[]): SmsSkip {
  const n = smsNumber(phone)
  if (!n) return 'invalid_number'
  const rate = rateFor(rates, n)
  return rate?.allowed ? null : 'country'
}
