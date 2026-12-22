// /api/integrations/[id]/ads - admins, for a connected Meta Ads / TikTok Ads integration:
//   GET                                      Meta: the connected Page → ad account pairs
//   POST { action: 'links', links: [...] }   Meta: replace the pairs ({ page_id, ad_account_id }), then sync
//   POST { action: 'select', ad_account_ids } TikTok: choose which granted ad accounts to report on (and sync them now)
//   POST { action: 'sync' }                  pull the latest spend now

import { NextResponse } from 'next/server'

import { requireRole } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { integrationError, readJson } from '@/lib/integrations/http'
import { selectAdAccounts } from '@/lib/ads/connection'
import { LinkError, listLinks, saveLinks, type LinkInput } from '@/lib/ads/links'
import { syncAdsIntegration } from '@/lib/ads/run-sync'
import { queueAdsConnectedEmails } from '@/lib/email/queue'

type Params = { params: Promise<{ id: string }> }

const MAX_LINKS = 100

function parseLinks(v: unknown): LinkInput[] | null {
  if (!Array.isArray(v) || v.length > MAX_LINKS) return null
  const out: LinkInput[] = []
  for (const l of v as Record<string, unknown>[]) {
    if (typeof l?.page_id !== 'string' || typeof l?.ad_account_id !== 'string') return null
    out.push({ page_id: l.page_id, ad_account_id: l.ad_account_id })
  }
  return out
}

const load = (db: ReturnType<typeof supabaseAdmin>, id: string, accountId: string) =>
  db.from('integrations').select('id, account_id, kind, config, secrets, last_ok_at').eq('id', id).eq('account_id', accountId).in('kind', ['meta_ads', 'tiktok_ads']).maybeSingle()

export async function GET(_request: Request, { params }: Params) {
  try {
    const ctx = await requireRole('admin')
    const { id } = await params
    const db = supabaseAdmin()
    const { data: row } = await load(db, id, ctx.accountId)
    if (!row) return NextResponse.json({ error: 'Integration not found' }, { status: 404 })
    return NextResponse.json({ links: await listLinks(db, row.id as string) })
  } catch (err) {
    return integrationError(err, 'GET /api/integrations/:id/ads')
  }
}

export async function POST(request: Request, { params }: Params) {
  try {
    const ctx = await requireRole('admin')
    const rl = checkRateLimit(`admin:adsSync:${ctx.userId}`, RATE_LIMITS.adminAction)
    if (!rl.success) return rateLimitResponse(rl)
    const { id } = await params
    const body = await readJson(request)
    if (!body) return NextResponse.json({ error: 'Request body must be a JSON object' }, { status: 400 })
    const db = supabaseAdmin()

    if (body.action === 'select') {
      // `ad_account_id` (one) is still accepted so a tab opened before the list existed keeps working.
      const ids = Array.isArray(body.ad_account_ids) ? body.ad_account_ids : typeof body.ad_account_id === 'string' ? [body.ad_account_id] : null
      if (!ids || ids.length > 200 || !ids.every((v) => typeof v === 'string')) return NextResponse.json({ error: 'Send the ad accounts to report on.' }, { status: 400 })
      if (!(await selectAdAccounts(db, ctx.accountId, id, ids as string[]))) return NextResponse.json({ error: 'That ad account was not shared with us.' }, { status: 400 })
      if (ids.length === 0) return NextResponse.json({ ok: true, rows: 0 })
    } else if (body.action !== 'sync' && body.action !== 'links') {
      return NextResponse.json({ error: 'Unknown action' }, { status: 400 })
    }

    const { data: row } = await load(db, id, ctx.accountId)
    if (!row) return NextResponse.json({ error: 'Integration not found' }, { status: 404 })

    if (body.action === 'links') {
      const links = parseLinks(body.links)
      if (!links || row.kind !== 'meta_ads') return NextResponse.json({ error: 'Send a list of Pages with their ad accounts.' }, { status: 400 })
      let added
      try {
        added = (await saveLinks(db, row as never, links)).added
      } catch (e) {
        if (e instanceof LinkError) return NextResponse.json({ error: e.message }, { status: 400 })
        throw e
      }
      if (added.length) await queueAdsConnectedEmails(db, ctx.accountId, row.id as string, ctx.userId, added)
      if (!links.length) return NextResponse.json({ ok: true, rows: 0 })
    }

    // Re-read: saving the pairs may have changed the config.
    const { data: fresh } = await load(db, id, ctx.accountId)
    const r = await syncAdsIntegration(db, fresh as never)
    if ('error' in r) return NextResponse.json({ ok: false, error: r.error })
    return NextResponse.json({ ok: true, rows: r.rows })
  } catch (err) {
    return integrationError(err, 'POST /api/integrations/:id/ads')
  }
}
