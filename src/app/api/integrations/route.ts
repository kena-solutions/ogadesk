// ============================================================
// /api/integrations (dashboard, cookie session) - Settings → Integrations
//
//   GET  - this workspace's integrations with their tools, plus plan usage. Secrets are never returned (hints only).
//   POST - connect one (admins). The connection is checked first: MCP handshake + tool discovery, Paystack key test.
// ============================================================

import { NextResponse } from 'next/server'

import { getCurrentAccount, requireRole } from '@/lib/auth/account'
import { getEntitlements } from '@/lib/billing/entitlements'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { credentialStatus, SPECS } from '@/lib/integrations/credentials'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import {
  INTEGRATION_PUBLIC_COLUMNS,
  TOOL_PUBLIC_COLUMNS,
  assertCanAddIntegration,
  createSchema,
  firstIssue,
  insertTools,
  prepareCreate,
} from '@/lib/integrations/manage'
import { integrationError, readJson } from '@/lib/integrations/http'
import { NON_AI_KINDS } from '@/lib/integrations/kinds'
import { catalogIdForKind, integrationIsLive, liveMap } from '@/lib/integrations/live'

export async function GET() {
  try {
    const ctx = await getCurrentAccount()
    const [ints, tools, ent] = await Promise.all([
      ctx.supabase.from('integrations').select(INTEGRATION_PUBLIC_COLUMNS).eq('account_id', ctx.accountId).order('created_at'),
      ctx.supabase.from('integration_tools').select(TOOL_PUBLIC_COLUMNS).eq('account_id', ctx.accountId).order('name'),
      getEntitlements(ctx.supabase, ctx.accountId),
    ])
    if (ints.error || tools.error) {
      console.error('[GET /api/integrations]', ints.error ?? tools.error)
      return NextResponse.json({ error: 'Could not load integrations' }, { status: 500 })
    }
    const byIntegration = new Map<string, unknown[]>()
    for (const t of tools.data ?? []) {
      const list = byIntegration.get(t.integration_id as string) ?? []
      list.push(t)
      byIntegration.set(t.integration_id as string, list)
    }
    const limit = ent.limits.integrations_max
    // Whether the platform admin has added the OAuth app each sign-in-based integration needs (the UI disables
    // Connect and explains why when not).
    const adminDb = supabaseAdmin()
    const specIds = Object.keys(SPECS)
    const statuses = await Promise.all(specIds.map((id) => credentialStatus(adminDb, ctx.accountId, id)))
    const keys = Object.fromEntries(specIds.map((id, i) => [id, statuses[i]]))
    // Usable here = the mode allows a key that exists (platform's, or this workspace's own), and sealing works.
    const usable = (id: string) => {
      const k = keys[id]!
      return !!process.env.ENCRYPTION_KEY && (k.mode === 'customer' ? k.own : k.mode === 'both' ? k.own || k.platform : k.platform)
    }
    const live = await liveMap(adminDb)
    return NextResponse.json({
      live,
      keys,
      platform: { google_calendar: usable('google_calendar'), meta_ads: usable('meta_ads'), tiktok_ads: usable('tiktok_ads') },
      integrations: (ints.data ?? []).map((i) => ({ ...i, tools: byIntegration.get(i.id as string) ?? [] })),
      usage: {
        used: (ints.data ?? []).filter((i) => !(NON_AI_KINDS as readonly string[]).includes(i.kind as string)).length,
        limit: typeof limit === 'number' ? limit : null,
        enabled: ent.features.ai_tools === true,
        plan: ent.planName,
      },
    })
  } catch (err) {
    return integrationError(err, 'GET /api/integrations')
  }
}

export async function POST(request: Request) {
  try {
    const ctx = await requireRole('admin')
    const rl = checkRateLimit(`admin:integrationCreate:${ctx.userId}`, RATE_LIMITS.adminAction)
    if (!rl.success) return rateLimitResponse(rl)

    const body = await readJson(request)
    if (!body) return NextResponse.json({ error: 'Request body must be a JSON object' }, { status: 400 })
    if (body.kind === 'google_calendar') {
      return NextResponse.json({ error: 'Use "Connect with Google" to add Google Calendar.' }, { status: 400 })
    }
    const parsed = createSchema.safeParse(body)
    if (!parsed.success) return NextResponse.json({ error: firstIssue(parsed.error) }, { status: 400 })

    const db = supabaseAdmin()
    const catalogId = catalogIdForKind(parsed.data.kind)
    if (catalogId && !(await integrationIsLive(catalogId, db))) return NextResponse.json({ error: 'This integration is not available.' }, { status: 403 })
    await assertCanAddIntegration(db, ctx.accountId)
    const prepared = await prepareCreate(parsed.data)

    const { data: row, error } = await db
      .from('integrations')
      .insert({ ...prepared.row, account_id: ctx.accountId, created_by: ctx.userId, status: 'connected', last_ok_at: new Date().toISOString() })
      .select(INTEGRATION_PUBLIC_COLUMNS)
      .single()
    if (error || !row) {
      console.error('[POST /api/integrations] insert', error)
      return NextResponse.json({ error: 'Could not save the integration' }, { status: 500 })
    }
    try {
      await insertTools(db, ctx.accountId, row.id as string, prepared.tools)
    } catch (e) {
      await db.from('integrations').delete().eq('id', row.id)
      throw e
    }
    const { data: tools } = await db.from('integration_tools').select(TOOL_PUBLIC_COLUMNS).eq('integration_id', row.id).order('name')
    return NextResponse.json({ integration: { ...row, tools: tools ?? [] } }, { status: 201 })
  } catch (err) {
    return integrationError(err, 'POST /api/integrations')
  }
}
