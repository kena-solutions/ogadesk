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
  ogadeskToolRows,
  newWebhookToken,
  prepareCreate,
} from '@/lib/integrations/manage'
import { ensureIfMissing, ensureSystemTable } from '@/lib/integrations/records'
import { isOgadesk, listOgadeskTools, OGADESK_BUILTIN, revokeOgadeskKey } from '@/lib/integrations/ogadesk'
import { APPOINTMENTS_PACK } from '@/lib/field-packs/appointments'
import { PAYMENTS_PACK } from '@/lib/field-packs/payments'
import { publicOrigin } from '@/lib/seo'
import { hasMinRole } from '@/lib/auth/roles'
import { integrationError, readJson } from '@/lib/integrations/http'
import { getPublicPlans } from '@/lib/billing/public-plans'
import { recommendPlan } from '@/lib/billing/plan-helpers'
import { catalogIdForKind, integrationIsLive, liveMap } from '@/lib/integrations/live'

export async function GET(request: Request) {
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
    const used = (ints.data ?? []).filter((i) => i.status === 'connected').length
    const atLimit = typeof limit === 'number' && used >= limit
    const canUpgrade = atLimit ? !!recommendPlan(await getPublicPlans(), ent.planId, { limitKey: 'integrations_max', used }) : false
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
    // Connected calendars / Paystack accounts get their Appointments / Payments tables (best effort, once per workspace).
    const connected = new Set((ints.data ?? []).filter((i) => i.status === 'connected').map((i) => i.kind as string))
    await Promise.allSettled([
      connected.has('google_calendar') ? ensureIfMissing(adminDb, ctx.accountId, APPOINTMENTS_PACK, 'appointments') : null,
      connected.has('paystack') ? ensureIfMissing(adminDb, ctx.accountId, PAYMENTS_PACK, 'payments') : null,
    ])
    // Paystack: the URL the workspace pastes in its Paystack dashboard to be told about payments right away (a token is
    // made on first sight for connections that predate it).
    const origin = publicOrigin(request)
    const withHooks = await Promise.all(
      (ints.data ?? []).map(async (i) => {
        if (i.kind === 'google_contacts') {
          // Sync bookkeeping stays server-side; the page only needs the settings and the status line.
          const { sync_token: _t, pull_page: _p, push_cursor: _c, tag_cursor: _g, group: _r, ...cfg } = (i.config ?? {}) as Record<string, unknown>
          return { ...i, config: cfg, webhook_url: null as string | null }
        }
        if (i.kind !== 'paystack') return { ...i, webhook_url: null as string | null }
        const cfg = (i.config ?? {}) as { webhook_token?: string }
        let token = cfg.webhook_token
        if (!token) {
          token = newWebhookToken()
          await adminDb.from('integrations').update({ config: { ...cfg, webhook_token: token } }).eq('id', i.id)
        }
        return { ...i, config: { ...cfg, webhook_token: undefined }, webhook_url: hasMinRole(ctx.role, 'admin') ? `${origin}/api/integrations/paystack/webhook/${token}` : null }
      }),
    )
    return NextResponse.json({
      live,
      keys,
      platform: { google_calendar: usable('google_calendar'), google_contacts: usable('google_contacts'), meta_ads: usable('meta_ads'), tiktok_ads: usable('tiktok_ads') },
      integrations: withHooks.map((i) => ({ ...i, tools: byIntegration.get(i.id as string) ?? [] })),
      usage: {
        // Every connected integration counts, whatever its kind (the same rows the database's insert-time limit counts).
        used,
        limit: typeof limit === 'number' ? limit : null,
        // A higher plan with more room exists (false on the best plan: the person should contact support instead).
        can_upgrade: canUpgrade,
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
    if (body.kind === OGADESK_BUILTIN) return await addOgadesk(ctx)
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
    if (parsed.data.kind === 'paystack') await ensureSystemTable(db, ctx.accountId, PAYMENTS_PACK)
    const { data: tools } = await db.from('integration_tools').select(TOOL_PUBLIC_COLUMNS).eq('integration_id', row.id).order('name')
    return NextResponse.json({ integration: { ...row, tools: tools ?? [] } }, { status: 201 })
  } catch (err) {
    return integrationError(err, 'POST /api/integrations')
  }
}

/** One click: the workspace's own tools. No address or token, one per workspace. */
async function addOgadesk(ctx: Awaited<ReturnType<typeof requireRole>>) {
  const db = supabaseAdmin()
  if (!(await integrationIsLive('mcp', db))) return NextResponse.json({ error: 'This integration is not available.' }, { status: 403 })
  const { data: mcp } = await db.from('integrations').select('config').eq('account_id', ctx.accountId).eq('kind', 'mcp')
  if ((mcp ?? []).some(isOgadesk)) return NextResponse.json({ error: 'OgaDesk is already added.' }, { status: 409 })
  await assertCanAddIntegration(db, ctx.accountId)
  const tools = ogadeskToolRows(await listOgadeskTools(db, ctx.accountId))
  const { data: row, error } = await db
    .from('integrations')
    .insert({ kind: 'mcp', name: 'OgaDesk', config: { builtin: OGADESK_BUILTIN }, account_id: ctx.accountId, created_by: ctx.userId, status: 'connected', last_ok_at: new Date().toISOString() })
    .select(INTEGRATION_PUBLIC_COLUMNS)
    .single()
  if (error || !row) {
    if (error?.code === '23505') return NextResponse.json({ error: 'OgaDesk is already added.' }, { status: 409 })
    console.error('[POST /api/integrations] ogadesk', error)
    await revokeOgadeskKey(db, ctx.accountId)
    return NextResponse.json({ error: 'Could not save the integration' }, { status: 500 })
  }
  try {
    await insertTools(db, ctx.accountId, row.id as string, tools)
  } catch (e) {
    await db.from('integrations').delete().eq('id', row.id)
    await revokeOgadeskKey(db, ctx.accountId)
    throw e
  }
  return NextResponse.json({ integration: row }, { status: 201 })
}
