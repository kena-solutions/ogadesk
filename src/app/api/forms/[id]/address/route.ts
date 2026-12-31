// ============================================================
// /api/forms/:id/address - where a lead form sits on a connected domain (agent+, like editing the form).
//
//   PUT { domainId, path }  → put it there
//   DELETE                  → take it off the domain
// ============================================================

import { removeFormAddress, setFormAddress } from '@/lib/domains/addresses'
import { withDomains } from '@/lib/domains/http'
import { DomainError } from '@/lib/domains/service'
import { supabaseAdmin } from '@/lib/flows/admin-client'

type Ctx = { params: Promise<{ id: string }> }
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function PUT(request: Request, { params }: Ctx) {
  const { id } = await params
  const body = (await request.json().catch(() => null)) as { domainId?: unknown; path?: unknown } | null
  return withDomains('agent', async (accountId) => {
    if (!UUID.test(id)) throw new DomainError('not_found', 404)
    if (typeof body?.domainId !== 'string' || !UUID.test(body.domainId) || typeof body.path !== 'string') throw new DomainError('invalid')
    return { address: await setFormAddress(supabaseAdmin(), accountId, id, body.domainId, body.path) }
  })
}

export async function DELETE(_request: Request, { params }: Ctx) {
  const { id } = await params
  return withDomains('agent', async (accountId) => {
    if (!UUID.test(id)) throw new DomainError('not_found', 404)
    await removeFormAddress(supabaseAdmin(), accountId, id)
    return { ok: true }
  })
}
