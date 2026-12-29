// ============================================================
// /api/account/domains - the addresses the workspace's forms are served from.
//
//   GET                  → { enabled, rootAvailable, domains, limit, used, forms }   (any member)
//   POST { name }        → the free <name>.ogadesk.com address                       (admin+)
//   POST { hostname }    → the business's own domain or subdomain                    (admin+)
// ============================================================

import { domainView, withDomains } from '@/lib/domains/http'
import { addFreeDomain, addOwnDomain, domainAllowance, DomainError, listDomains } from '@/lib/domains/service'
import { supabaseAdmin } from '@/lib/flows/admin-client'

export async function GET() {
  return withDomains('viewer', async (accountId, { config }) => {
    const db = supabaseAdmin()
    const rows = await listDomains(db, accountId)
    const [allowance, { data: forms }] = await Promise.all([
      domainAllowance(db, accountId, rows),
      db.from('forms').select('id, name, public_id, kind, status').eq('account_id', accountId).is('archived_at', null).order('name'),
    ])
    return {
      enabled: config.enabled,
      rootAvailable: !!config.rootZones,
      domains: rows.map((r) => domainView(r, config.target)),
      ...allowance,
      forms: forms ?? [],
    }
  })
}

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { name?: unknown; hostname?: unknown } | null
  return withDomains('admin', async (accountId, deps) => {
    const db = supabaseAdmin()
    if (typeof body?.name === 'string') return { domain: domainView(await addFreeDomain(db, accountId, body.name, deps), deps.config.target) }
    if (typeof body?.hostname === 'string') return { domain: domainView(await addOwnDomain(db, accountId, body.hostname, deps), deps.config.target) }
    throw new DomainError('invalid')
  })
}
