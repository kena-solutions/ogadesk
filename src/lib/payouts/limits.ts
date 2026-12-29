// Account lookups cost a provider call and reveal a name, so they are limited per user.
export const PAYOUT_LOOKUP_LIMIT = { limit: 10, windowMs: 60_000 }
