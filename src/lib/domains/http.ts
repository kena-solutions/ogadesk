import type { SupabaseClient } from '@supabase/supabase-js'
import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import type { AccountRole } from '@/lib/auth/roles'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'

import { CloudflareError } from './cloudflare'
import { emailDomainNotice } from './notify'
import { proofName, proofValue, registeredDomain, relativeName } from './names'
import { domainConfig, DomainError, type Deps, type DomainRow } from './service'

/** What the settings screen is told about one domain. */
export function domainView(row: DomainRow, target: string) {
  const record = (type: 'TXT' | 'CNAME', full: string, value: string, found: boolean) => ({ type, name: relativeName(full, row.hostname), full, value, found })
  // The records a subdomain's owner adds by hand. A root domain moves its nameservers instead.
  const dns =
    row.kind === 'root' || row.status === 'active' || row.status === 'removed'
      ? []
      : [record('TXT', proofName(row.hostname), proofValue(row.verify_token), !!row.verified_at), record('CNAME', row.hostname, target, row.details.waiting === 'certificate')]
  const moving = row.kind === 'root' && row.status === 'pending' && !row.verified_at
  return {
    id: row.id,
    hostname: row.hostname,
    zone: registeredDomain(row.hostname),
    kind: row.kind,
    status: row.status,
    target,
    dns,
    waiting: row.status === 'verifying' || row.status === 'pending' ? row.details.waiting ?? null : null,
    checkedAt: row.checked_at ?? null,
    // Our side failed to prepare the nameservers; it is retried.
    stuck: row.kind === 'root' && !row.cf_zone_id && !!row.details.error,
    nameservers: moving ? row.details.nameservers ?? [] : null,
    records: moving ? row.details.records ?? [] : null,
    failedRecords: moving ? row.details.failed ?? [] : null,
  }
}
export type DomainView = ReturnType<typeof domainView>

/** The real Cloudflare, DNS and email. */
export async function domainDeps(db: SupabaseClient): Promise<Deps> {
  const config = await domainConfig(db)
  return { config, notify: (row, event) => emailDomainNotice(db, config, row, event) }
}

/** Role, rate limit (writes) and error answers shared by the domain routes. */
export async function withDomains(role: AccountRole, run: (accountId: string, deps: Deps) => Promise<object>): Promise<Response> {
  try {
    const { accountId, userId } = await requireRole(role)
    if (role !== 'viewer') {
      const limit = checkRateLimit(`domains:${userId}`, RATE_LIMITS.adminAction)
      if (!limit.success) return rateLimitResponse(limit)
    }
    return NextResponse.json(await run(accountId, await domainDeps(supabaseAdmin())))
  } catch (err) {
    if (err instanceof DomainError) return NextResponse.json({ error: err.code }, { status: err.status })
    if (err instanceof CloudflareError) {
      console.error('[domains] Cloudflare:', err.message)
      return NextResponse.json({ error: 'provider' }, { status: 502 })
    }
    return toErrorResponse(err)
  }
}
