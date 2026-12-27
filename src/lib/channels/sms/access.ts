import type { SupabaseClient } from '@supabase/supabase-js'

import { metaValue } from '@/lib/platform-config'

import { loadRates } from './rates'

// Who may use SMS: the platform offers it (admin switch) and the workspace's country is one we text in. There is no
// per-workspace switch: one-way SMS is not a channel. `optedIn` only records that the free sign-up credits were
// claimed. Service-role client, account id already authorised.

/** Is SMS offered at all? The platform admin's switch (admin console → Platform settings → SMS). */
export async function smsOffered(db: SupabaseClient): Promise<boolean> {
  return (await metaValue('SMS_ENABLED', db).catch(() => undefined)) === 'on'
}

export interface SmsAccess {
  /** The platform switch. */
  offered: boolean
  /** The owner's country is one SMS is allowed in (or is not known). */
  countryOk: boolean
  /** The owner turned SMS on. */
  optedIn: boolean
  /** Has templates, credits or campaigns already. */
  used: boolean
  /** Offered and allowed here: the workspace could turn it on. */
  available: boolean
  /** Shown: offered and allowed here. SMS is not a channel, so there is nothing to switch on (the opt-in only claims the free credits). */
  enabled: boolean
}

/**
 * Who may see SMS: the platform offers it (a switch `metaValue` already keeps for a minute) and the owner's country
 * is one we text in. Two small reads and the country list. The browser gets the answer once, with the channels
 * (`/api/account/channels` -> `useAuth().smsAvailable`); routes ask again only to guard themselves.
 */
export async function smsAccess(db: SupabaseClient, accountId: string): Promise<SmsAccess> {
  const offered = await smsOffered(db)
  if (!offered) return { offered, countryOk: false, optedIn: false, used: false, available: false, enabled: false }
  const [{ data: owner }, rates] = await Promise.all([
    db.from('account_members').select('user_id').eq('account_id', accountId).eq('account_role', 'owner').is('support_session_id', null).limit(1).maybeSingle(),
    loadRates(db),
  ])
  const ownerId = (owner as { user_id?: string } | null)?.user_id
  const { data: profile } = ownerId ? await db.from('profiles').select('country').eq('user_id', ownerId).maybeSingle() : { data: null }
  const raw = (profile as { country?: string | null } | null)?.country
  const country = typeof raw === 'string' && /^[A-Za-z]{2}$/.test(raw) ? raw.toUpperCase() : null
  const countryOk = country === null || rates.some((r) => r.allowed && r.country === country)
  return { offered, countryOk, optedIn: false, used: false, available: countryOk, enabled: countryOk }
}

/** Whether the workspace already claimed its free sign-up credits. */
export async function smsOptedIn(db: SupabaseClient, accountId: string): Promise<boolean> {
  const { data } = await db.from('accounts').select('sms_enabled_at').eq('id', accountId).maybeSingle()
  return Boolean((data as { sms_enabled_at?: string | null } | null)?.sms_enabled_at)
}
