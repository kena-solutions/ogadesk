import { NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'

import { requireRole, toErrorResponse, type AccountContext } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { loadEmbedder, isQuietEmbedError } from '@/lib/ai/embedder'
import { toVectorLiteral } from '@/lib/ai/embeddings'
import {
  DUPLICATE_MIN_SIMILARITY,
  copyId,
  groupPairs,
  normalizeText,
  pairKey,
  type PairCopy,
} from '@/lib/ai/ingest/dedupe'
import { contentToQa, parseQaPairs, qaToContent, type QaPair } from '@/lib/ai/ingest/qa'
import { runKnowledgeQueue } from '@/lib/ai/ingest/pipeline'
import { IN_REQUEST_BUDGET_MS, canEditSource } from '@/lib/ai/ingest/route-helpers'
import { removeSourceFile } from '@/lib/ai/ingest/source-actions'
import { getT } from '@/lib/i18n/translate'

const t = getT('Api')

/** Q&A pairs compared by meaning in one scan; text matching has no such limit. */
const MAX_COMPARED = 2000
const CHECK_BATCH = 100

/**
 * POST /api/ai/knowledge/duplicates  (agent+)
 *
 *   { action: 'check', pairs, name?, link_agent_id? } → { matches }   before adding Q&A pairs
 *   { action: 'scan' }                                → { pairs, documents, capped }
 *   { action: 'remove', pairs, documents }            → { removed, skipped }
 */
export async function POST(request: Request) {
  try {
    const ctx = await requireRole('agent')
    const limit = checkRateLimit(`ai-dupes:${ctx.userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)

    const body = await request.json().catch(() => null)
    if (body?.action === 'check') return NextResponse.json(await check(ctx, body))
    if (body?.action === 'scan') return NextResponse.json(await scan(ctx))
    if (body?.action === 'remove') return NextResponse.json(await remove(ctx, body))
    return NextResponse.json({ error: t('common.invalidRequestBody') }, { status: 400 })
  } catch (err) {
    return toErrorResponse(err)
  }
}

interface SourceInfo {
  id: string
  name: string
  type: string
  created_by: string | null
  config: unknown
}

interface DocInfo {
  id: string
  source_id: string
  title: string
  content?: string
  content_hash?: string | null
}

async function loadSources(ctx: AccountContext) {
  const [sources, links, agents] = await Promise.all([
    ctx.supabase.from('ai_knowledge_sources').select('id, name, type, created_by, config').eq('account_id', ctx.accountId),
    ctx.supabase.from('ai_agent_knowledge').select('agent_id, source_id').eq('account_id', ctx.accountId),
    ctx.supabase.from('ai_agents').select('id, name, knowledge_mode, kind').eq('account_id', ctx.accountId),
  ])
  if (sources.error) throw sources.error
  // Agents in 'all' mode keep every answer that survives anywhere, so links are all that matter.
  const linked = ((agents.data ?? []) as { id: string; name: string; knowledge_mode: string; kind?: string }[]).filter(
    (a) => a.kind !== 'router' && a.knowledge_mode !== 'all',
  )
  const agentNames = Object.fromEntries(linked.map((a) => [a.id, a.name]))
  const agentIds = new Map<string, string[]>()
  for (const l of (links.data ?? []) as { agent_id: string; source_id: string }[]) {
    if (l.agent_id in agentNames) agentIds.set(l.source_id, [...(agentIds.get(l.source_id) ?? []), l.agent_id])
  }
  const byId = new Map(((sources.data ?? []) as SourceInfo[]).map((s) => [s.id, s]))
  return { byId, agentIds, agentNames }
}

/** Every Q&A pair in the library. */
async function loadPairs(ctx: AccountContext) {
  const { byId, agentIds, agentNames } = await loadSources(ctx)
  const qaIds = [...byId.values()].filter((s) => s.type === 'qa').map((s) => s.id)
  const copies: PairCopy[] = []
  if (qaIds.length > 0) {
    const { data, error } = await ctx.supabase
      .from('ai_knowledge_documents')
      .select('id, source_id, title, content')
      .eq('account_id', ctx.accountId)
      .in('source_id', qaIds)
      .order('created_at', { ascending: true })
    if (error) throw error
    for (const doc of (data ?? []) as DocInfo[]) {
      const source = byId.get(doc.source_id) as SourceInfo
      contentToQa(doc.content ?? '').forEach((pair, index) =>
        copies.push({
          ...pair,
          documentId: doc.id,
          index,
          sourceId: source.id,
          sourceName: source.name,
          editable: canEditSource(ctx, source.created_by),
          agentIds: agentIds.get(source.id) ?? [],
        }),
      )
    }
  }
  return { copies, byId, agentIds, agentNames }
}

/** Which new pairs the library (or the list itself) already has. */
async function check(ctx: AccountContext, body: Record<string, unknown>) {
  const pairs = parseQaPairs(body.pairs)
  if (pairs.length === 0) return { matches: [] }
  const { copies } = await loadPairs(ctx)
  const byKey = new Map(copies.map((c) => [pairKey(c), c]))
  const byQuestion = new Map(copies.map((c) => [normalizeText(c.question), c]))

  // Skipping a pair must not leave the agent being set up without the answer.
  const agentId = typeof body.link_agent_id === 'string' ? body.link_agent_id : ''
  let reachable: (c: PairCopy) => boolean = () => true
  if (agentId) {
    const { data: agent } = await ctx.supabase
      .from('ai_agents')
      .select('knowledge_mode')
      .eq('id', agentId)
      .eq('account_id', ctx.accountId)
      .maybeSingle()
    if (agent && agent.knowledge_mode !== 'all') reachable = (c) => c.agentIds.includes(agentId)
  }

  interface Match {
    index: number
    kind: 'identical' | 'similar'
    /** Start as "don't add". */
    skip: boolean
    question: string
    answer: string
    /** null = it repeats an earlier row of this list. */
    sourceName: string | null
  }
  const matches: Match[] = []
  const found = (index: number, kind: Match['kind'], skip: boolean, c: QaPair & { sourceName?: string }) =>
    matches.push({ index, kind, skip, question: c.question, answer: c.answer, sourceName: c.sourceName ?? null })

  const rest: number[] = []
  const seen = new Map<string, QaPair>()
  pairs.forEach((pair, index) => {
    const key = pairKey(pair)
    const same = byKey.get(key)
    const repeat = seen.get(key)
    seen.set(key, pair)
    if (repeat) return found(index, 'identical', true, repeat)
    if (same) return found(index, 'identical', reachable(same), same)
    const asked = byQuestion.get(normalizeText(pair.question))
    if (asked) return found(index, 'similar', false, asked)
    rest.push(index)
  })

  // Then by meaning. Best effort: without an embeddings provider only the text matches are reported.
  const db = supabaseAdmin()
  const { embed } = await loadEmbedder(db, ctx.accountId)
  if (embed && rest.length > 0 && copies.length > 0) {
    const byId = new Map(copies.map((c) => [copyId(c), c]))
    const name = typeof body.name === 'string' ? body.name.trim() : ''
    try {
      for (let at = 0; at < rest.length; at += CHECK_BATCH) {
        const part = rest.slice(at, at + CHECK_BATCH)
        // Same input shape as indexing: the source name, then the pair.
        const { vectors, model } = await embed(part.map((i) => `${name ? `${name}\n\n` : ''}${qaToContent([pairs[i]])}`))
        const { data, error } = await db.rpc('match_ai_knowledge_qa_closest', {
          p_account_id: ctx.accountId,
          p_embeddings: vectors.map(toVectorLiteral),
          p_model: model,
          p_min_similarity: DUPLICATE_MIN_SIMILARITY,
        })
        if (error) throw error
        for (const row of (data ?? []) as { item: number; document_id: string; chunk_index: number }[]) {
          const copy = byId.get(copyId({ documentId: row.document_id, index: row.chunk_index }))
          if (copy) found(part[row.item], 'similar', false, copy)
        }
      }
    } catch (err) {
      if (!isQuietEmbedError(err)) console.error('[ai/knowledge/duplicates check] meaning match failed:', err)
    }
  }
  return { matches: matches.sort((a, b) => a.index - b.index) }
}

/** Repeated Q&A pairs and identical documents across the library. */
async function scan(ctx: AccountContext) {
  const { copies, byId, agentIds, agentNames } = await loadPairs(ctx)

  let similar: [string, string][] = []
  if (copies.length > 1) {
    const { data, error } = await supabaseAdmin().rpc('find_ai_knowledge_similar', {
      p_account_id: ctx.accountId,
      p_min_similarity: DUPLICATE_MIN_SIMILARITY,
      p_max_chunks: MAX_COMPARED,
    })
    if (error) console.error('[ai/knowledge/duplicates scan] meaning match failed:', error)
    similar = ((data ?? []) as { a_document: string; a_index: number; b_document: string; b_index: number }[]).map((r) => [
      copyId({ documentId: r.a_document, index: r.a_index }),
      copyId({ documentId: r.b_document, index: r.b_index }),
    ])
  }

  const { data: docs, error } = await ctx.supabase
    .from('ai_knowledge_documents')
    .select('id, source_id, title, content_hash')
    .eq('account_id', ctx.accountId)
    .not('content_hash', 'is', null)
    .order('created_at', { ascending: true })
  if (error) throw error
  const byHash = new Map<string, DocInfo[]>()
  for (const d of (docs ?? []) as DocInfo[]) {
    if (byId.get(d.source_id)?.type === 'qa') continue
    byHash.set(d.content_hash as string, [...(byHash.get(d.content_hash as string) ?? []), d])
  }
  const documents = [...byHash.values()]
    .filter((g) => g.length > 1)
    .map((g) =>
      g.map((d) => {
        const source = byId.get(d.source_id) as SourceInfo
        return {
          documentId: d.id,
          title: d.title,
          sourceName: source.name,
          type: source.type,
          // A web page would come back on the next sync.
          editable: (source.type === 'text' || source.type === 'file') && canEditSource(ctx, source.created_by),
          agentIds: agentIds.get(source.id) ?? [],
        }
      }),
    )

  return { pairs: groupPairs(copies, similar), documents, agents: agentNames, capped: copies.length > MAX_COMPARED }
}

/** Delete the ticked copies. Anything that changed since the scan is skipped. */
async function remove(ctx: AccountContext, body: Record<string, unknown>) {
  const { supabase, accountId } = ctx
  const wanted = Array.isArray(body.pairs) ? (body.pairs as (Partial<PairCopy> | null)[]) : []
  const documentIds = Array.isArray(body.documents) ? body.documents.filter((d): d is string => typeof d === 'string') : []
  const { copies, byId } = await loadPairs(ctx)
  let removed = 0
  let skipped = 0

  const current = new Map(copies.map((c) => [copyId(c), c]))
  const drop = new Map<string, Set<number>>()
  for (const w of wanted) {
    const c = w && current.get(copyId({ documentId: String(w.documentId), index: Number(w.index) }))
    if (!c || !c.editable || c.question !== w.question || c.answer !== w.answer) {
      skipped += 1
      continue
    }
    drop.set(c.documentId, (drop.get(c.documentId) ?? new Set()).add(c.index))
  }

  const admin: SupabaseClient = supabaseAdmin()
  const reindex: string[] = []
  for (const [documentId, indexes] of drop) {
    const inDoc = copies.filter((c) => c.documentId === documentId)
    const sourceId = inDoc[0].sourceId
    const left = inDoc.filter((c) => !indexes.has(c.index))
    if (left.length === 0) {
      const { error } = await supabase.from('ai_knowledge_sources').delete().eq('id', sourceId).eq('account_id', accountId)
      if (error) throw error
    } else {
      const { error } = await supabase
        .from('ai_knowledge_documents')
        .update({ content: qaToContent(left), content_hash: null, status: 'queued', error: null })
        .eq('id', documentId)
        .eq('account_id', accountId)
      if (error) throw error
      await supabase.from('ai_knowledge_sources').update({ status: 'processing' }).eq('id', sourceId).eq('account_id', accountId)
      reindex.push(sourceId)
    }
    removed += indexes.size
  }

  if (documentIds.length > 0) {
    const { data, error } = await supabase
      .from('ai_knowledge_documents')
      .select('id, source_id, content_hash')
      .eq('account_id', accountId)
      .not('content_hash', 'is', null)
    if (error) throw error
    const docs = (data ?? []) as DocInfo[]
    const gone = new Set<string>()
    for (const id of documentIds) {
      const doc = docs.find((d) => d.id === id)
      const source = doc && byId.get(doc.source_id)
      // Never the last copy.
      const another = doc && docs.some((d) => d.id !== id && !gone.has(d.id) && d.content_hash === doc.content_hash)
      if (!source || !another || (source.type !== 'text' && source.type !== 'file') || !canEditSource(ctx, source.created_by)) {
        skipped += 1
        continue
      }
      const { error: delErr } = await supabase.from('ai_knowledge_sources').delete().eq('id', source.id).eq('account_id', accountId)
      if (delErr) throw delErr
      await removeSourceFile(admin, accountId, source)
      gone.add(id)
      removed += 1
    }
  }

  const deadline = Date.now() + IN_REQUEST_BUDGET_MS
  for (const sourceId of reindex) await runKnowledgeQueue(admin, { deadline, onlySourceId: sourceId })
  return { removed, skipped }
}
