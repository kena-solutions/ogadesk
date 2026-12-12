import { NextResponse } from 'next/server'
import { ForbiddenError, UnauthorizedError, requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { retryTemplateForAccount } from '@/lib/whatsapp/template-retry'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// POST /api/whatsapp/templates/[id]/retry - send a template that failed to reach WhatsApp again. Admin+.
export async function POST(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params
    if (!UUID_RE.test(id)) return NextResponse.json({ error: 'Invalid template id.' }, { status: 400 })
    const { supabase, accountId, userId } = await requireRole('admin')
    const limit = checkRateLimit(`whatsapp-admin:${userId}`, RATE_LIMITS.whatsappAdmin)
    if (!limit.success) return rateLimitResponse(limit)
    return await retryTemplateForAccount(supabase, accountId, userId, id)
  } catch (error) {
    if (error instanceof UnauthorizedError || error instanceof ForbiddenError) return toErrorResponse(error)
    console.error('Error retrying template:', error)
    return NextResponse.json({ error: 'Could not retry the template.' }, { status: 500 })
  }
}
