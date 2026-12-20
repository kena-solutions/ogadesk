import type { SupabaseClient } from '@supabase/supabase-js'

import { getEntitlements } from '@/lib/billing/entitlements'

/** What the plan allows (a number, or null for no limit); the old fixed cap while a plan has no value yet. */
export async function emailLimit(db: SupabaseClient, accountId: string, key: 'email_domains' | 'email_mailboxes', fallback: number): Promise<number | null> {
  const { limits } = await getEntitlements(db, accountId)
  const value = limits[key]
  if (value === null) return null
  return typeof value === 'number' ? value : fallback
}

export const reached = (count: number, limit: number | null) => limit !== null && count >= limit
