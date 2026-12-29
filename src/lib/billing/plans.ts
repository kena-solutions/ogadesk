
/**
 * Catalogue of limit / feature keys (labels for the landing page and
 * settings UI). The VALUES live in the `plans` table - edit
 * scripts/seed-plans.ts and run `npm run seed:plans`. Unknown keys in
 * the DB are ignored, so adding a limit = add it here + seed + enforce.
 * null = unlimited.
 */
export const LIMIT_DEFS = {
  whatsapp_connections: 'WhatsApp numbers',
  emails_per_day: 'Emails / day',
  emails_per_month: 'Emails / month',
  sms_free_per_month: 'Free SMS credits / month',
  email_domains: 'Email domains',
  email_mailboxes: 'Email mailboxes',
  seats: 'Team members',
  workspaces: 'Workspaces you own',
  contacts: 'Contacts',
  messages_per_month: 'Messages / month',
  broadcast_recipients_per_month: 'Broadcast recipients / month',
  broadcasts_per_month: 'Broadcasts / month',
  automations: 'Automations',
  flows: 'Chatbot flows',
  pipelines: 'Pipelines',
  templates: 'Message templates',
  quick_replies: 'Quick replies',
  api_keys: 'API keys',
  webhook_endpoints: 'Outbound webhooks',
  ai_replies_per_month: 'AI replies / month',
  // OgaDesk AI credits (tokens) a plan includes. Missing = none, null = unlimited. A business's own key is never limited.
  ai_tokens_per_month: 'AI credits (tokens) / month',
  integrations_max: 'Connected integrations (AI tools)',
  storage_mb: 'Media storage (MB)',
  custom_fields_max: 'Custom contact fields',
  custom_tables_max: 'Custom tables',
  custom_records_max: 'Custom table rows',
  forms_max: 'Forms and support buttons',
  custom_domains_max: 'Custom domains',
  form_submissions_per_month: 'Form leads / month',
} as const

export const FEATURE_DEFS = {
  channel_whatsapp: 'WhatsApp channel',
  channel_web_chat: 'Website chat channel',
  channel_email: 'Email channel',
  broadcasts: 'Broadcast campaigns',
  broadcast_scheduling: 'Schedule broadcasts for later',
  broadcast_recurring: 'Repeating broadcasts',
  automations: 'Automations',
  flows: 'Chatbot flow builder',
  ai_assistant: 'AI reply assistant',
  public_api: 'Public API',
  mcp: 'Claude / MCP connection',
  outbound_webhooks: 'Outbound webhooks',
  csv_import: 'CSV import / export',
  coexistence: 'Use your existing WhatsApp Business app number',
  custom_connection: 'Bring your own Meta app',
  priority_support: 'Priority support',
  custom_fields: 'Custom fields, segments and tables',
  forms: 'Lead forms and support button',
  forms_advanced: 'Form scoring, round-robin and welcome message',
  ai_tools: 'AI tools and integrations (MCP, HTTP, Calendar, Paystack)',
  remove_branding: 'Remove OgaDesk branding',
} as const

/**
 * Features that predate their catalogue entry. A plan row that has never
 * been re-seeded has no key for them, and a missing key normally means
 * "locked" - for these it means "included" so existing accounts keep
 * working until the plan is explicitly set to false.
 */
export const DEFAULT_ON_FEATURES: readonly FeatureKey[] = ['custom_fields', 'forms', 'channel_whatsapp', 'channel_web_chat', 'channel_email', 'broadcast_scheduling', 'broadcast_recurring']

/** Workspaces can set up a sending domain, but nothing is sent yet. Flip when email sending ships. */
const EMAIL_SENDING_LIVE: boolean = true
/** Listed in the catalogue but not sold yet: left off plan feature lists until it works. */
export const UNRELEASED_FEATURES: readonly string[] = EMAIL_SENDING_LIVE ? [] : ['channel_email']
/** Limits whose feature has not shipped: shown marked "coming soon". */
export const UPCOMING_LIMITS: readonly string[] = EMAIL_SENDING_LIVE ? [] : ['emails_per_day', 'emails_per_month']

export type LimitKey = keyof typeof LIMIT_DEFS
export type FeatureKey = keyof typeof FEATURE_DEFS

export type PlanRow = {
  id: string
  name: string
  description: string | null
  currency: string
  price_monthly: number
  price_quarterly: number
  price_annual: number
  limits: Partial<Record<LimitKey, number | null>>
  features: Partial<Record<FeatureKey, boolean>>
  is_featured: boolean
  sort_order: number
  /** Free trial of this plan, in days (0 = none). Set per plan in the admin console. */
  trial_days?: number
  /** Given to people who sign up without choosing a plan (at most one plan). */
  trial_on_signup?: boolean
  /** Optional badge text beside "Save N%" for the quarterly / annual toggle. */
  promo_quarterly?: string | null
  promo_annual?: string | null
}
