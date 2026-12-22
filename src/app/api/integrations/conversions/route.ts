// /api/integrations/conversions - POST (admins): connect (or update) the Meta / TikTok conversions feed for this workspace.
//   { network: 'meta'|'tiktok', dataset_id, access_token?, test_event_code? }
// The token comes from Events Manager (Meta: dataset > Settings > Conversions API; TikTok: Events Manager > event set).
// One feed per network per workspace; the token is write-only (kept when left empty on update).

import { assertIntegrationRoom } from '@/lib/integrations/manage'
import { integrationIsLive } from '@/lib/integrations/live'
import { NextResponse } from 'next/server'
import { z } from 'zod'

import { requireRole } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { firstIssue, sealSecrets } from '@/lib/integrations/manage'
import { integrationError, readJson } from '@/lib/integrations/http'

const schema = z.object({
  network: z.enum(['meta', 'tiktok']),
  dataset_id: z.string().trim().regex(/^[A-Za-z0-9_-]{4,64}$/, 'That does not look like a dataset / event set id.'),
  access_token: z.string().trim().min(10).max(2000).optional(),
  test_event_code: z.string().trim().max(40).optional(),
})

export const CONVERSION_KIND = { meta: 'meta_conversions', tiktok: 'tiktok_conversions' } as const
const NAME = { meta: 'Meta Conversion Leads', tiktok: 'TikTok Conversions' } as const

export async function POST(request: Request) {
  try {
    const ctx = await requireRole('admin')
    const rl = checkRateLimit(`admin:conversionsConnect:${ctx.userId}`, RATE_LIMITS.adminAction)
    if (!rl.success) return rateLimitResponse(rl)
    const body = await readJson(request)
    if (!body) return NextResponse.json({ error: 'Request body must be a JSON object' }, { status: 400 })
    const parsed = schema.safeParse(body)
    if (!parsed.success) return NextResponse.json({ error: firstIssue(parsed.error) }, { status: 400 })
    const { network, dataset_id, access_token, test_event_code } = parsed.data
    const kind = CONVERSION_KIND[network]

    const db = supabaseAdmin()
    if (!(await integrationIsLive(network === 'meta' ? 'meta_conversion_leads' : 'tiktok_conversions', db))) return NextResponse.json({ error: 'This integration is not available.' }, { status: 403 })
    const { data: existing } = await db.from('integrations').select('id, config, secrets, secret_hints').eq('account_id', ctx.accountId).eq('kind', kind).maybeSingle()
    if (!existing && !access_token) return NextResponse.json({ error: 'Paste the access token from Events Manager.' }, { status: 400 })
    if (!existing) await assertIntegrationRoom(db, ctx.accountId) // every integration counts toward the plan limit

    const events = (existing?.config as { events?: { lead?: boolean; won?: boolean } } | null)?.events ?? { lead: true, won: true }
    const config = { dataset_id, test_event_code: test_event_code || null, events }
    if (existing) {
      const patch = { config, status: 'connected', last_error: null, ...(access_token ? sealSecrets({ access_token }) : {}) }
      const { error } = await db.from('integrations').update(patch).eq('id', existing.id)
      if (error) throw new Error(error.message)
      return NextResponse.json({ id: existing.id, updated: true })
    }
    const { data: row, error } = await db
      .from('integrations')
      .insert({ account_id: ctx.accountId, kind, name: NAME[network], status: 'connected', config, ...sealSecrets({ access_token: access_token as string }), created_by: ctx.userId })
      .select('id')
      .single()
    if (error || !row) throw new Error(error?.message ?? 'insert failed')
    return NextResponse.json({ id: row.id, updated: false })
  } catch (err) {
    return integrationError(err, 'POST /api/integrations/conversions')
  }
}
