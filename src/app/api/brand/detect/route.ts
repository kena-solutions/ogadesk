// POST { url } → { brand }: reads a brand off a website (admin+). Nothing is saved; the logo is copied into our storage.
// Errors: invalid (not a website), blocked (not a public https address), unreachable, too_large, limit (too many tries).

import { importBrand } from '@/lib/brand/import'
import { EmailDomainError } from '@/lib/channels/email/domains'
import { withEmail } from '@/lib/channels/email/route-helpers'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { checkRateLimit, RATE_LIMITS } from '@/lib/rate-limit'

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { url?: unknown } | null
  return withEmail('admin', async (accountId, userId) => {
    if (!checkRateLimit(`brand-detect:${userId}`, RATE_LIMITS.brandDetect).success) throw new EmailDomainError('limit', 429)
    return { brand: await importBrand(supabaseAdmin(), accountId, body?.url) }
  })
}
