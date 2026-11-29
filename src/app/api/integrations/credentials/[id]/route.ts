// /api/integrations/credentials/[id] - a workspace's own app keys for an integration the platform lets them override
// (Google Calendar, Meta Ads, TikTok Ads). Admins only; secrets are write-only (hints come back, never values).
//   GET    - mode, whether the platform has keys, whether this workspace saved its own, and the hints
//   PUT    - { values: { field: "..." } } save / replace (blank fields keep what is stored); refused when the mode is 'platform'
//   DELETE - go back to the platform's keys (refused when the mode is 'customer': they would have none)

import { NextResponse } from 'next/server'

import { requireRole } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { credentialStatus, isOverridable, removeOwnCredentials, saveOwnCredentials } from '@/lib/integrations/credentials'
import { integrationError, readJson } from '@/lib/integrations/http'

type Ctx = { params: Promise<{ id: string }> }

export async function GET(_req: Request, { params }: Ctx) {
  try {
    const ctx = await requireRole('admin')
    const { id } = await params
    if (!isOverridable(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    return NextResponse.json(await credentialStatus(supabaseAdmin(), ctx.accountId, id))
  } catch (err) {
    return integrationError(err, 'GET /api/integrations/credentials')
  }
}

export async function PUT(request: Request, { params }: Ctx) {
  try {
    const ctx = await requireRole('admin')
    const rl = checkRateLimit(`admin:integrationKeys:${ctx.userId}`, RATE_LIMITS.adminAction)
    if (!rl.success) return rateLimitResponse(rl)
    const { id } = await params
    if (!isOverridable(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const body = await readJson(request)
    if (!body) return NextResponse.json({ error: 'Request body must be a JSON object' }, { status: 400 })
    const input: Record<string, string> = {}
    if (body.values && typeof body.values === 'object' && !Array.isArray(body.values)) {
      for (const [k, v] of Object.entries(body.values as Record<string, unknown>)) if (typeof v === 'string') input[k] = v.slice(0, 500)
    }
    const db = supabaseAdmin()
    const status = await credentialStatus(db, ctx.accountId, id)
    if (status.mode === 'platform') return NextResponse.json({ error: 'This integration uses the platform keys only.' }, { status: 403 })
    const error = await saveOwnCredentials(db, ctx.accountId, ctx.userId, id, input)
    if (error) return NextResponse.json({ error }, { status: 400 })
    return NextResponse.json(await credentialStatus(db, ctx.accountId, id))
  } catch (err) {
    return integrationError(err, 'PUT /api/integrations/credentials')
  }
}

export async function DELETE(_req: Request, { params }: Ctx) {
  try {
    const ctx = await requireRole('admin')
    const { id } = await params
    if (!isOverridable(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const db = supabaseAdmin()
    const status = await credentialStatus(db, ctx.accountId, id)
    if (status.mode === 'customer') return NextResponse.json({ error: 'This integration needs your own keys.' }, { status: 403 })
    await removeOwnCredentials(db, ctx.accountId, id)
    return NextResponse.json(await credentialStatus(db, ctx.accountId, id))
  } catch (err) {
    return integrationError(err, 'DELETE /api/integrations/credentials')
  }
}
