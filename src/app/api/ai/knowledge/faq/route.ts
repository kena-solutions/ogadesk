import { NextResponse } from 'next/server'

import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { checkAiAdminGate } from '@/lib/ai/admin-gate'
import { AiError } from '@/lib/ai/types'
import { extractFaqs } from '@/lib/ai/ingest/faq-extract'
import { FAQ_SEGMENT_CHARS } from '@/lib/ai/ingest/faq-segments'
import { FetchPageError, fetchPage, normalizeHttpUrl } from '@/lib/ai/ingest/fetch'
import { htmlToText } from '@/lib/ai/ingest/html'
import { discoverWebsitePages } from '@/lib/ai/ingest/website'
import { capText, FAQ_IMPORT_MAX_PAGES } from '@/lib/ai/ingest/limits'
import { getT } from '@/lib/i18n/translate'

const t = getT('Api')

/**
 * POST /api/ai/knowledge/faq  (agent+)
 *
 * Import FAQs for a Q&A source, one step per request so the browser can show progress. Nothing is saved.
 *   { action: 'pages', url }     → { urls }   the pages of a website
 *   { action: 'read', url }      → { title, text }
 *   { action: 'extract', text }  → { pairs }  uses AI credits
 */
export async function POST(request: Request) {
  try {
    const { accountId, userId } = await requireRole('agent')
    const limit = checkRateLimit(`ai-faq:${userId}`, RATE_LIMITS.aiFaqImport)
    if (!limit.success) return rateLimitResponse(limit)

    const body = await request.json().catch(() => null)
    const action = body?.action

    if (action === 'pages' || action === 'read') {
      const url = normalizeHttpUrl(typeof body.url === 'string' ? body.url : '')
      if (!url) return NextResponse.json({ error: t('ai.library.urlInvalid') }, { status: 400 })
      if (action === 'pages') {
        const { urls } = await discoverWebsitePages({ startUrl: url, maxPages: FAQ_IMPORT_MAX_PAGES, include: [], exclude: [] })
        return NextResponse.json({ urls })
      }
      const page = await fetchPage(url)
      const isHtml = /html/i.test(page.contentType) || /<(html|body)\b/i.test(page.body)
      const { title, text } = isHtml ? htmlToText(page.body) : { title: null, text: page.body }
      return NextResponse.json({ title, text: capText(text) })
    }

    if (action === 'extract') {
      const text = typeof body.text === 'string' ? body.text.trim() : ''
      if (!text || text.length > FAQ_SEGMENT_CHARS) {
        return NextResponse.json({ error: t('ai.library.contentRequired') }, { status: 400 })
      }
      const db = supabaseAdmin()
      if (!(await checkAiAdminGate(db, accountId)).allowed) {
        return NextResponse.json({ error: t('ai.library.faqPaused') }, { status: 503 })
      }
      return NextResponse.json({ pairs: await extractFaqs(db, accountId, text) })
    }

    return NextResponse.json({ error: t('ai.library.typeInvalid') }, { status: 400 })
  } catch (err) {
    if (err instanceof AiError) return NextResponse.json({ error: err.message, code: err.code }, { status: err.status })
    if (err instanceof FetchPageError) return NextResponse.json({ error: err.message, code: err.code }, { status: 422 })
    return toErrorResponse(err)
  }
}
