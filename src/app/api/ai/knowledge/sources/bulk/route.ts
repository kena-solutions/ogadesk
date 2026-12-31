import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { parseIdList } from '@/lib/ai/agent-input'
import { SOURCE_COLUMNS, runKnowledgeQueue, type SourceRow } from '@/lib/ai/ingest/pipeline'
import { IN_REQUEST_BUDGET_MS, canEditSource } from '@/lib/ai/ingest/route-helpers'
import { queueReindex, removeSourceFile } from '@/lib/ai/ingest/source-actions'
import { getT } from '@/lib/i18n/translate'

const t = getT('Api')

const MAX_IDS = 200

/**
 * POST /api/ai/knowledge/sources/bulk  { action: 'reindex' | 'delete', ids }
 *
 * The same rules as one source at a time: admins, or the agent who added it. Ids that are not this account's, or that
 * the person may not change, are left alone and counted in `skipped`.
 */
export async function POST(request: Request) {
  try {
    const ctx = await requireRole('agent')
    const { supabase, accountId, userId } = ctx
    const limit = checkRateLimit(`ai-library-bulk:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)

    const body = (await request.json().catch(() => null)) as { action?: unknown; ids?: unknown } | null
    const action = body?.action
    const ids = parseIdList(body?.ids, MAX_IDS)
    if ((action !== 'reindex' && action !== 'delete') || !ids?.length) {
      return NextResponse.json({ error: t('common.invalidRequestBody') }, { status: 400 })
    }

    const { data, error } = await supabase
      .from('ai_knowledge_sources')
      .select(`${SOURCE_COLUMNS}, created_by`)
      .eq('account_id', accountId)
      .in('id', ids)
    if (error) {
      console.error('[ai/knowledge/sources/bulk] load error:', error)
      return NextResponse.json({ error: t('ai.library.loadFailed') }, { status: 500 })
    }
    const rows = ((data ?? []) as unknown as (SourceRow & { created_by: string | null })[])
      .filter((r) => canEditSource(ctx, r.created_by))
    const done = rows.map((r) => r.id)
    const skipped = ids.length - done.length
    if (done.length === 0) return NextResponse.json({ done, skipped })

    const admin = supabaseAdmin()
    if (action === 'delete') {
      const { error: delErr } = await supabase.from('ai_knowledge_sources').delete().eq('account_id', accountId).in('id', done)
      if (delErr) {
        console.error('[ai/knowledge/sources/bulk] delete error:', delErr)
        return NextResponse.json({ error: t('ai.library.deleteFailed') }, { status: 500 })
      }
      for (const row of rows) await removeSourceFile(admin, accountId, row)
    } else {
      for (const row of rows) await queueReindex(admin, row)
      // What doesn't fit in this request is finished by the knowledge cron.
      await runKnowledgeQueue(admin, { deadline: Date.now() + IN_REQUEST_BUDGET_MS, onlyAccountId: accountId })
    }
    return NextResponse.json({ done, skipped })
  } catch (err) {
    return toErrorResponse(err)
  }
}
