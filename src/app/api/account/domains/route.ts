// ============================================================
// /api/account/domains - the addresses the workspace's forms are served from.
//
//   GET                  → { enabled, rootAvailable, domains, limit, used, addresses }   (any member)
//   POST { hostname }    → the business's own domain or subdomain                    (admin+)
// ============================================================

import { listAddresses } from '@/lib/domains/addresses'
import { domainView, withDomains } from '@/lib/domains/http'
import { addOwnDomain, domainAllowance, DomainError, listDomains } from '@/lib/domains/service'
import { supabaseAdmin } from '@/lib/flows/admin-client'

export async function GET() {
  return withDomains('viewer', async (accountId, { config }) => {
    const db = supabaseAdmin()
    const rows = await listDomains(db, accountId)
    const [allowance, addresses, { data: forms }] = await Promise.all([
      domainAllowance(db, accountId, rows),
      listAddresses(db, accountId),
      db.from('forms').select('id, name, public_id').eq('account_id', accountId),
    ])
    const byId = new Map(((forms ?? []) as { id: string; name: string; public_id: string }[]).map((f) => [f.id, f]))
    return {
      enabled: config.enabled,
      rootAvailable: !!config.rootZones,
      domains: rows.map((r) => domainView(r, config.target)),
      ...allowance,
      addresses: addresses.map((a) => ({ ...a, formName: byId.get(a.formId)?.name ?? '', publicId: byId.get(a.formId)?.public_id ?? '' })),
    }
  })
}

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { hostname?: unknown } | null
  return withDomains('admin', async (accountId, deps) => {
    const db = supabaseAdmin()
    if (typeof body?.hostname === 'string') return { domain: domainView(await addOwnDomain(db, accountId, body.hostname, deps), deps.config.target) }
    throw new DomainError('invalid')
  })
}
