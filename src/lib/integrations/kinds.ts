// Integration kinds that are not AI tools (ad accounts, conversion feeds). They live in `integrations` but never count
// toward the AI-tools plan limit and have no tools.
export const NON_AI_KINDS = ['meta_ads', 'tiktok_ads', 'meta_conversions', 'tiktok_conversions', 'google_contacts'] as const
