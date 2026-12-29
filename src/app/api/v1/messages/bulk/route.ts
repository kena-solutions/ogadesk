// ============================================================
// POST /api/v1/messages/bulk - one transactional email or SMS template to up to 100 recipients
// (scope: messages:send). WhatsApp in bulk is POST /api/v1/broadcasts.
//
// Body:
//   {
//     "channel": "sms",                       // sms | email
//     "template": { "id": "<uuid>", "params": { "shop": "Ada's" } },   // params shared by everyone
//     "from": "ACME",                         // optional, as in POST /messages
//     "recipients": [
//       { "to": "+2348012345678", "params": { "order_id": "A1" }, "contact_id": "<uuid>" }
//     ]
//   }
//
// Send an `Idempotency-Key` header to make retries safe: repeating the same request sends nothing twice.
//
// Response (200):
//   { "data": { "summary": { "total", "sent", "failed", ... },
//               "results": [ { "row", "to", "status", "message_id", "code", "error" } ] } }
// ============================================================

import { requireApiKey } from '@/lib/auth/api-context'
import { bulkList } from '@/lib/api/v1/bulk'
import { badRequest, ok, rateLimited, toApiErrorResponse } from '@/lib/api/v1/respond'
import { checkRateLimit, RATE_LIMITS } from '@/lib/rate-limit'
import { MAX_BULK_RECIPIENTS, sendTransactionalBulk } from '@/lib/templates/transactional-bulk'

export const maxDuration = 60

export async function POST(request: Request) {
  try {
    const ctx = await requireApiKey(request, 'messages:send')
    const limit = checkRateLimit(`apikey-bulk:${ctx.keyId}`, RATE_LIMITS.publicApiBulkSend)
    if (!limit.success) throw rateLimited(limit)

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    if (!body || typeof body !== 'object') throw badRequest('Request body must be a JSON object')
    if (body.channel !== 'email' && body.channel !== 'sms') throw badRequest("'channel' must be email or sms. For WhatsApp in bulk use POST /broadcasts")
    const template = body.template as { id?: unknown } | null | undefined
    if (!template || typeof template.id !== 'string') throw badRequest("'template.id' is required")
    if (body.from !== undefined && (typeof body.from !== 'string' || body.from.length > 120)) throw badRequest("'from' must be a text of at most 120 characters")
    const key = request.headers.get('idempotency-key')?.trim()
    if (key && key.length > 200) throw badRequest('Idempotency-Key is limited to 200 characters')
    const recipients = bulkList(body.recipients, 'recipients', MAX_BULK_RECIPIENTS)

    return ok(
      await sendTransactionalBulk(ctx.supabase, ctx.accountId, {
        channel: body.channel,
        template,
        from: body.from as string | undefined,
        recipients,
        idempotencyKey: key || undefined,
      }),
    )
  } catch (err) {
    return toApiErrorResponse(err)
  }
}
