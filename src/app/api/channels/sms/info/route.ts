// GET /api/channels/sms/info - what the SMS campaign form needs: the credit balance, the sender the texts go
// out from, and the credits one message part costs (any member).

import { pickSender } from '@/lib/channels/sms/campaign'
import { loadRates } from '@/lib/channels/sms/rates'
import { withSms } from '@/lib/channels/sms/route-helpers'
import { supabaseAdmin } from '@/lib/flows/admin-client'

export async function GET() {
  return withSms('viewer', async (accountId) => {
    const db = supabaseAdmin()
    const [{ data: credits }, sender, rates] = await Promise.all([
      db.from('sms_credits').select('balance, free').eq('account_id', accountId).maybeSingle(),
      pickSender(db),
      loadRates(db),
    ])
    const c = credits as { balance?: number; free?: number } | null
    const allowed = rates.filter((r) => r.allowed)
    return {
      balance: c?.balance ?? 0,
      free: c?.free ?? 0,
      sender: sender ? { id: sender.id, value: sender.value, kind: sender.kind } : null,
      creditsPerPart: allowed.length ? Math.min(...allowed.map((r) => r.credits_per_part)) : 1,
    }
  })
}
