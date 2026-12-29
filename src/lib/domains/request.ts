import type { SupabaseClient } from '@supabase/supabase-js'
import { headers } from 'next/headers'

import { customerHost } from './names'
import { servingDomain, type Served } from './service'

/** The customer domain this page was asked for on; `host` is null on our own hostnames. */
export async function requestDomain(db: SupabaseClient): Promise<{ host: string | null; served: Served | null }> {
  const host = customerHost((await headers()).get('host'), process.env.NEXT_PUBLIC_APP_URL)
  return { host, served: host ? await servingDomain(db, host) : null }
}

/** A customer's domain shows only its own workspace's forms. */
export async function formAllowedOnHost(db: SupabaseClient, accountId: string): Promise<boolean> {
  const { host, served } = await requestDomain(db)
  return !host || served?.accountId === accountId
}
