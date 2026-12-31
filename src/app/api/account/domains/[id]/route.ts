// ============================================================
// /api/account/domains/:id - one address.
//
//   GET                        → { zone, host: { name, url } | null }: where its DNS is managed   (any member)
//   POST { action: 'check' }   → look at DNS and Cloudflare again                                 (admin+)
//   DELETE                     → remove it                                                        (admin+)
// ============================================================

import { NextResponse } from 'next/server'

import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { lookupZone } from '@/lib/channels/email/zone'
import { domainView, withDomains } from '@/lib/domains/http'
import { checkOwnDomain, DomainError, listDomains, removeDomain } from '@/lib/domains/service'
import { supabaseAdmin } from '@/lib/flows/admin-client'

type Ctx = { params: Promise<{ id: string }> }
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function GET(_request: Request, { params }: Ctx) {
  const { id } = await params
  try {
    const { accountId } = await getCurrentAccount()
    // Only ever looks up one of the workspace's own saved domains, never a name from the request.
    const saved = (await listDomains(supabaseAdmin(), accountId)).find((d) => d.id === id)
    if (!saved) return NextResponse.json({ error: 'not_found' }, { status: 404 })
    return NextResponse.json(await lookupZone(saved.hostname))
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function POST(request: Request, { params }: Ctx) {
  const { id } = await params
  const body = (await request.json().catch(() => null)) as { action?: unknown } | null
  return withDomains('admin', async (accountId, deps) => {
    if (!UUID.test(id)) throw new DomainError('not_found', 404)
    if (body?.action !== 'check') throw new DomainError('invalid')
    const row = await checkOwnDomain(supabaseAdmin(), accountId, id, deps)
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
