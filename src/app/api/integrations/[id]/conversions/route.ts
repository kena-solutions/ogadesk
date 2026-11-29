// /api/integrations/[id]/conversions - POST (admins) for a Meta / TikTok conversions feed:
//   { action: 'settings', events: { lead, won } }   which events are sent
//   { action: 'test' }                              send one test event (needs a test event code) so it shows in Events Manager

import { NextResponse } from 'next/server'
import { z } from 'zod'

import { requireRole } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { decrypt } from '@/lib/whatsapp/encryption'
import { integrationError, readJson } from '@/lib/integrations/http'
import { sendMetaEvent } from '@/lib/conversions/meta'
import { sendTiktokEvent } from '@/lib/conversions/tiktok'
import { ConversionError, ConversionSkip, type ConversionInput } from '@/lib/conversions/types'

const schema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('settings'), events: z.object({ lead: z.boolean(), won: z.boolean() }) }),
  z.object({ action: z.literal('test') }),
])

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await requireRole('admin')
    const rl = checkRateLimit(`admin:conversionsTest:${ctx.userId}`, RATE_LIMITS.adminAction)
    if (!rl.success) return rateLimitResponse(rl)
    const { id } = await params
    const body = await readJson(request)
    const parsed = schema.safeParse(body ?? {})
    if (!parsed.success) return NextResponse.json({ error: 'Unknown action' }, { status: 400 })

    const db = supabaseAdmin()
    const { data: row } = await db.from('integrations').select('id, kind, config, secrets').eq('id', id).eq('account_id', ctx.accountId).in('kind', ['meta_conversions', 'tiktok_conversions']).maybeSingle()
    if (!row) return NextResponse.json({ error: 'Integration not found' }, { status: 404 })
    const cfg = (row.config ?? {}) as { dataset_id?: string; test_event_code?: string | null; events?: { lead: boolean; won: boolean } }

    if (parsed.data.action === 'settings') {
      await db.from('integrations').update({ config: { ...cfg, events: parsed.data.events } }).eq('id', id)
      return NextResponse.json({ ok: true })
    }

    if (!cfg.test_event_code) return NextResponse.json({ ok: false, error: 'Add a test event code first (Events Manager → Test events), then send the test.' })
    let token = ''
    try {
      token = (JSON.parse(decrypt(row.secrets as string)) as { access_token?: string }).access_token ?? ''
    } catch {
      /* handled below */
    }
    if (!token || !cfg.dataset_id) return NextResponse.json({ ok: false, error: 'The access token or dataset id is missing.' })
    const input: ConversionInput = {
      eventId: `test:${id}:${Date.now()}`,
      event: 'lead',
      eventTime: Math.floor(Date.now() / 1000),
      value: null,
      currency: null,
      contact: { ctwaClid: 'test-click-id', ttclid: null, phone: '2340000000000', email: 'test@example.com' },
      wabaId: 'test-waba',
    }
    try {
      if (row.kind === 'meta_conversions') await sendMetaEvent(token, cfg.dataset_id, input, { testEventCode: cfg.test_event_code })
      else await sendTiktokEvent(token, cfg.dataset_id, input, { testEventCode: cfg.test_event_code })
      await db.from('integration_sync_log').insert({ account_id: ctx.accountId, integration_id: id, type: 'event', status: 'ok', message: 'test event sent', rows_count: 1 })
      return NextResponse.json({ ok: true })
    } catch (e) {
      const message = e instanceof ConversionError || e instanceof ConversionSkip || e instanceof Error ? e.message : 'Test failed'
      await db.from('integration_sync_log').insert({ account_id: ctx.accountId, integration_id: id, type: 'event', status: 'error', message: message.slice(0, 300), rows_count: 1 })
      return NextResponse.json({ ok: false, error: message })
    }
  } catch (err) {
    return integrationError(err, 'POST /api/integrations/:id/conversions')
  }
}
