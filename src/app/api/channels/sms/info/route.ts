// GET /api/channels/sms/info - everything the SMS screens need in one call: the credit balance (and free credits
// that can still be claimed), the sender the texts go out from, and the credits one message part costs (any member).
// Pack prices are not here: they are slow to work out and only the "Buy credits" dialog needs them.

import { pickSender } from '@/lib/channels/sms/campaign'
import { loadRates } from '@/lib/channels/sms/rates'
import { withSms } from '@/lib/channels/sms/route-helpers'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { TtlCache } from '@/lib/ttl-cache'

// The monthly free top-up only needs to run now and then, not on every page view.
const topups = new TtlCache<null>(10 * 60_000)

export async function GET() {
  return withSms('viewer', async (accountId) => {
    const db = supabaseAdmin()
    await topups.get(accountId, async () => {
      await Promise.resolve(db.rpc('sms_monthly_topup', { p_account: accountId })).catch(() => null)
      return null
    })
    const [{ data: credits }, sender, rates, { data: claimable }] = await Promise.all([
      db.from('sms_credits').select('balance, free').eq('account_id', accountId).maybeSingle(),
      pickSender(db),
      loadRates(db),
      db.rpc('sms_signup_credits', { p_account: accountId }),
    ])
    const c = credits as { balance?: number; free?: number } | null
    const allowed = rates.filter((r) => r.allowed)
    return {
      balance: c?.balance ?? 0,
      free: c?.free ?? 0,
      claimable: Number(claimable ?? 0),
      sender: sender ? { id: sender.id, value: sender.value, kind: sender.kind } : null,
      creditsPerPart: allowed.length ? Math.min(...allowed.map((r) => r.credits_per_part)) : 1,
    }
  })
}
