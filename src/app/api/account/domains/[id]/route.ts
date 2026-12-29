// ============================================================
// /api/account/domains/:id - one address (admin+).
//
//   POST { action: 'check' }            → look at DNS and Cloudflare again
//   POST { action: 'confirm' }          → root domain: the copied records are right, show the nameservers
//   POST { action: 'home', formId }     → the form its front page shows (null = none)
//   DELETE                              → remove it
// ============================================================

import { domainView, withDomains } from '@/lib/domains/http'
import { checkOwnDomain, confirmRecords, DomainError, removeDomain, setHomeForm } from '@/lib/domains/service'
import { supabaseAdmin } from '@/lib/flows/admin-client'

type Ctx = { params: Promise<{ id: string }> }
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function POST(request: Request, { params }: Ctx) {
  const { id } = await params
  const body = (await request.json().catch(() => null)) as { action?: unknown; formId?: unknown } | null
  return withDomains('admin', async (accountId, deps) => {
    const db = supabaseAdmin()
    if (!UUID.test(id)) throw new DomainError('not_found', 404)
    const formId = typeof body?.formId === 'string' && UUID.test(body.formId) ? body.formId : null
    const row =
      body?.action === 'check' ? await checkOwnDomain(db, accountId, id, deps)
      : body?.action === 'confirm' ? await confirmRecords(db, accountId, id, deps)
      : body?.action === 'home' ? await setHomeForm(db, accountId, id, formId)
      : null
    if (!row) throw new DomainError('invalid')
    return { domain: domainView(row, deps.config.target) }
  })
}

export async function DELETE(_request: Request, { params }: Ctx) {
  const { id } = await params
  return withDomains('admin', async (accountId, deps) => {
    if (!UUID.test(id)) throw new DomainError('not_found', 404)
    await removeDomain(supabaseAdmin(), accountId, id, deps)
    return { ok: true }
  })
}
