// Safe for the browser: no server-only imports.

/** The ad accounts a TikTok connection reports on: the chosen list, or the single account older connections stored. */
export function selectedAdAccounts(config: { ad_account_ids?: string[] | null; ad_account_id?: string | null } | null | undefined): string[] {
  if (Array.isArray(config?.ad_account_ids)) return config.ad_account_ids
  return config?.ad_account_id ? [config.ad_account_id] : []
}
