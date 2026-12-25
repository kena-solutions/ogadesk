import type { SupabaseClient } from '@supabase/supabase-js'
import { describe, expect, it, vi } from 'vitest'

import { smsAccess } from './access'

const flag = vi.hoisted(() => ({ on: 'on' as string | undefined }))
vi.mock('@/lib/platform-config', () => ({ metaValue: async () => flag.on }))

interface World { optedIn?: boolean; country?: string | null; templates?: number; credits?: number; campaigns?: number }

function db(w: World): SupabaseClient {
  const table: Record<string, () => unknown> = {
    accounts: () => ({ sms_enabled_at: w.optedIn ? '2026-01-01' : null }),
    account_members: () => ({ user_id: 'u1' }),
    profiles: () => ({ country: w.country ?? null }),
    sms_country_rates: () => [{ country: 'KE', dial_code: '254', credits_per_part: 1, cost_usd_per_part: null, allowed: true }, { country: 'US', dial_code: '1', credits_per_part: 1, cost_usd_per_part: null, allowed: false }],
  }
  const counts: Record<string, number> = { sms_templates: w.templates ?? 0, sms_credits: w.credits ?? 0, campaigns: w.campaigns ?? 0 }
  return {
    from: (t: string) => {
      const q: Record<string, unknown> = {}
      for (const m of ['select', 'eq', 'is', 'limit']) q[m] = () => q
      q.maybeSingle = async () => ({ data: table[t]?.() ?? null })
      q.then = (resolve: (v: unknown) => void) => resolve(t in counts ? { count: counts[t], data: null, error: null } : { data: table[t]?.() ?? [], error: null })
      return q
    },
  } as unknown as SupabaseClient
}

describe('smsAccess', () => {
  it('is off when the platform does not offer SMS', async () => {
    flag.on = undefined
    expect(await smsAccess(db({ optedIn: true, country: 'KE' }), 'a')).toMatchObject({ offered: false, available: false, enabled: false })
    flag.on = 'on'
  })
  it('can be turned on in an allowed country but is not shown until it is', async () => {
    expect(await smsAccess(db({ country: 'KE' }), 'a')).toMatchObject({ available: true, enabled: false, optedIn: false })
  })
  it('is shown once opted in, or when the workspace already has SMS things', async () => {
    expect((await smsAccess(db({ country: 'KE', optedIn: true }), 'a')).enabled).toBe(true)
    expect((await smsAccess(db({ country: 'KE', templates: 2 }), 'a')).enabled).toBe(true)
    expect((await smsAccess(db({ country: 'KE', credits: 1 }), 'a')).enabled).toBe(true)
  })
  it('is hidden in a country that is not allowed, even if it was used', async () => {
    expect(await smsAccess(db({ country: 'US', optedIn: true, templates: 3 }), 'a')).toMatchObject({ countryOk: false, available: false, enabled: false })
  })
  it('does not hide SMS when the country is not known', async () => {
    expect((await smsAccess(db({ country: null, optedIn: true }), 'a')).enabled).toBe(true)
  })
})
