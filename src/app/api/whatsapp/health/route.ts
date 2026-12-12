import { NextResponse } from 'next/server'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { resolveWhatsAppCredentialsAsync, type WhatsAppConfigRow } from '@/lib/whatsapp/resolve-config'
import { getPhoneNumberHealth } from '@/lib/whatsapp/meta-api'
import {
  parseMessagingLimit,
  parseQualityRating,
  type NumberHealth,
} from '@/lib/whatsapp/phone-health'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'

const CACHE_HEADERS = { 'Cache-Control': 'private, max-age=300' }
const MAX_NUMBERS = 10

function reply(numbers: NumberHealth[]) {
  return NextResponse.json({ numbers }, { headers: CACHE_HEADERS })
}

type Row = WhatsAppConfigRow & { label?: string | null; verified_name?: string | null; display_phone_number?: string | null }

const name = (c: Row) => c.label || c.verified_name || c.display_phone_number || c.phone_number_id

/**
 * Health of every WhatsApp number in the workspace. One number failing its lookup never hides the others:
 * it is reported as `unavailable` and the rest come back normally.
 */
async function healthOf(c: Row): Promise<NumberHealth> {
  const base = { id: c.id, name: name(c), displayPhoneNumber: c.display_phone_number ?? null, quality: 'UNKNOWN' as const, limit: null }
  if (c.status !== 'connected' || !c.phone_number_id) return { ...base, state: 'disconnected' }
  try {
    const creds = await resolveWhatsAppCredentialsAsync(c)
    const info = await getPhoneNumberHealth({ phoneNumberId: creds.phoneNumberId, accessToken: creds.accessToken })
    return {
      ...base,
      state: 'connected',
      displayPhoneNumber: info.display_phone_number ?? base.displayPhoneNumber,
      quality: parseQualityRating(info.quality_rating),
      limit: parseMessagingLimit(info.whatsapp_business_manager_messaging_limit),
    }
  } catch (err) {
    console.error('[whatsapp/health] lookup failed:', err instanceof Error ? err.message : err)
    return { ...base, state: 'unavailable' }
  }
}

export async function GET() {
  try {
    const { supabase, accountId, userId } = await getCurrentAccount()

    const limit = checkRateLimit(`whatsapp-health:${userId}`, RATE_LIMITS.whatsappHealth)
    if (!limit.success) return rateLimitResponse(limit)

    const { data: configs } = await supabase
      .from('whatsapp_config')
      .select('*')
      .eq('account_id', accountId)
      .order('created_at', { ascending: true })

    const rows = ((configs ?? []) as Row[]).slice(0, MAX_NUMBERS)
    return reply(await Promise.all(rows.map(healthOf)))
  } catch (err) {
    return toErrorResponse(err)
  }
}
