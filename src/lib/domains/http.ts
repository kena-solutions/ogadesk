import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import type { AccountRole } from '@/lib/auth/roles'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'

import { CloudflareError } from './cloudflare'
import { proofName, proofValue, registeredDomain, relativeName } from './names'
import { domainConfig, DomainError, type Deps, type DomainRow } from './service'

/** What the settings screen is told about one domain. Nameservers only once the records have been checked. */
export function domainView(row: DomainRow, target: string) {
  const moved = row.status === 'pending' || row.status === 'active' || row.status === 'removed'
  const record = (type: 'TXT' | 'CNAME', full: string, value: string, found: boolean) => ({ type, name: relativeName(full, row.hostname), full, value, found })
  // The records the customer adds by hand. A root domain needs only the proof: the rest is in the zone we create.
  const dns =
    row.status === 'active' || row.status === 'removed' || (row.kind === 'root' && row.verified_at)
      ? []
      : [
          record('TXT', proofName(row.hostname), proofValue(row.verify_token), !!row.verified_at),
          ...(row.kind === 'subdomain' ? [record('CNAME', row.hostname, target, row.details.waiting === 'certificate')] : []),
        ]
  return {
    id: row.id,
    hostname: row.hostname,
    zone: registeredDomain(row.hostname),
    kind: row.kind,
    status: row.status,
    homeFormId: row.home_form_id,
    target,
    dns,
    waiting: row.status === 'verifying' || row.status === 'pending' ? row.details.waiting ?? null : null,
    checkedAt: row.checked_at ?? null,
    nameservers: row.kind === 'root' && moved && row.status !== 'active' ? row.details.nameservers ?? [] : null,
    records: row.status === 'review' ? row.details.records ?? [] : null,
    failedRecords: row.status === 'review' ? row.details.failed ?? [] : null,
  }
}
export type DomainView = ReturnType<typeof domainView>

/** Role, rate limit (writes) and error answers shared by the domain routes. */
export async function withDomains(role: AccountRole, run: (accountId: string, deps: Deps) => Promise<object>): Promise<Response> {
  try {
    const { accountId, userId } = await requireRole(role)
    if (role !== 'viewer') {
      const limit = checkRateLimit(`domains:${userId}`, RATE_LIMITS.adminAction)
      if (!limit.success) return rateLimitResponse(limit)
    }
    return NextResponse.json(await run(accountId, { config: await domainConfig(supabaseAdmin()) }))
  } catch (err) {
    if (err instanceof DomainError) return NextResponse.json({ error: err.code }, { status: err.status })
    if (err instanceof CloudflareError) {
      console.error('[domains] Cloudflare:', err.message)
      return NextResponse.json({ error: 'provider' }, { status: 502 })
    }
    return toErrorResponse(err)
  }
}
