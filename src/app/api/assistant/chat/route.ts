// POST /api/assistant/chat (any member): one turn with the in-app assistant, streamed as server-sent events.
// Body: { text, conversation_id?, pathname?, locale? }. Events are JSON lines `data: {...}` (see ServerEvent).
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { runAssistantTurn, type ServerEvent } from '@/lib/assistant/chat'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

const MAX_TEXT = 4000

export async function POST(request: Request) {
  try {
    const { userId, accountId, role } = await requireRole('viewer')
    const own = checkRateLimit(`assistant:${userId}`, RATE_LIMITS.assistantChat)
    if (!own.success) return rateLimitResponse(own)
    const acct = checkRateLimit(`assistant-acct:${accountId}`, RATE_LIMITS.assistantChatAccount)
    if (!acct.success) return rateLimitResponse(acct)

    const body = (await request.json().catch(() => null)) as { text?: unknown; continuation?: unknown; conversation_id?: unknown; pathname?: unknown; locale?: unknown } | null
    const text = typeof body?.text === 'string' ? body.text.trim().slice(0, MAX_TEXT) : ''
    const continuation = body?.continuation === true
    if (!text && !continuation) return Response.json({ error: 'Type a message first.' }, { status: 400 })
    const str = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null)

    const encoder = new TextEncoder()
    const stream = new ReadableStream({
      async start(controller) {
        const emit = (e: ServerEvent) => { try { controller.enqueue(encoder.encode(`data: ${JSON.stringify(e)}\n\n`)) } catch { /* client went away */ } }
        try {
          await runAssistantTurn(supabaseAdmin(), {
            accountId, userId, role, text, continuation, emit,
            conversationId: str(body?.conversation_id, 64), pathname: str(body?.pathname, 200), locale: str(body?.locale, 10),
          })
        } catch (e) {
          console.error('[assistant/chat]', e instanceof Error ? e.message : e)
          emit({ type: 'notice', kind: 'unavailable', message: 'Something went wrong. Please try again.' })
          emit({ type: 'done', messageId: null, credits: null })
        } finally {
          controller.close()
        }
      },
    })
    return new Response(stream, { headers: { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering': 'no' } })
  } catch (err) {
    return toErrorResponse(err)
  }
}
