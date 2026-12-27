/** Why people failed, most common first: shared by the results page and the results email. */
export function topFailures(errors: (string | null)[], limit = 10): { reason: string; n: number }[] {
  const counts = new Map<string, number>()
  for (const error of errors) {
    const reason = (error ?? 'Unknown').replace(/\s+/g, ' ').trim().slice(0, 100) || 'Unknown'
    counts.set(reason, (counts.get(reason) ?? 0) + 1)
  }
  return [...counts].map(([reason, n]) => ({ reason, n })).sort((a, b) => b.n - a.n).slice(0, limit)
}

/** campaign_recipients.skip_reason → its label under `EmailCampaigns` in the message files. */
export const SKIP_KEY: Record<string, 'skipCancelled' | 'skipUnsubscribed' | 'skipNoAddress' | 'skipBlocked' | 'skipNoCredits' | 'skipCountry' | 'skipInvalidNumber' | 'skipBadAddress'> = {
  unsubscribed: 'skipUnsubscribed', no_address: 'skipNoAddress', blocked: 'skipBlocked', no_credits: 'skipNoCredits', country: 'skipCountry', cancelled: 'skipCancelled', invalid_number: 'skipInvalidNumber', bad_address: 'skipBadAddress',
}
export const skipKey = (reason: string, sms: boolean) => (reason === 'no_address' && sms ? 'skipNoNumber' : (SKIP_KEY[reason] ?? 'skipOther'))
