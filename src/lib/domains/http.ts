import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import type { AccountRole } from '@/lib/auth/roles'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'

import { CloudflareError } from './cloudflare'
import { proofName, proofValue } from './names'
import { domainConfig, DomainError, type Deps, type DomainRow } from './service'

/** What the settings screen is told about one domain. Nameservers only once the records have been checked. */
export function domainView(row: DomainRow, target: string) {
  const moved = row.status === 'pending' || row.status === 'active' || row.status === 'removed'
  return {
    id: row.id,
    hostname: row.hostname,
    kind: row.kind,
    status: row.status,
    homeFormId: row.home_form_id,
    proof: row.verified_at ? null : { name: proofName(row.hostname), value: proofValue(row.verify_token) },
    cname: row.kind === 'subdomain' && row.status !== 'active' ? { name: row.hostname, value: target } : null,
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
