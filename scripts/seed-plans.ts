/**
 * Upserts plan tiers into the `plans` table. Safe to re-run in any
 * environment — editing a number here and re-running is how a tier
 * change is rolled out (no deploy).
 *
 *   node --env-file=.env.local scripts/seed-plans.ts
 *   (or: npm run seed:plans)
 *
 * Needs NEXT_PUBLIC_SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY.
 * null limit = unlimited. Prices are placeholders (NGN) — tune freely.
 * Keys must exist in src/lib/billing/plans.ts to be shown/enforced.
 */
const PLANS = [
  {
    id: 'free',
    name: 'Free',
    description: 'Try it with one number and a small team.',
    price_monthly: 0,
    price_quarterly: 0,
    price_annual: 0,
    sort_order: 0,
    is_featured: false,
    limits: {
      emails_per_day: 50,
      emails_per_month: 500,
      whatsapp_connections: 1,
      seats: 2,
      workspaces: 1,
      contacts: 250,
      messages_per_month: 1000,
      broadcast_recipients_per_month: 0,
      broadcasts_per_month: 0,
      automations: 2,
      flows: 1,
      pipelines: 1,
      templates: 5,
      quick_replies: 10,
      api_keys: 1,
      webhook_endpoints: 1,
      ai_replies_per_month: 0,
      ai_tokens_per_month: 0,
      integrations_max: 0,
      storage_mb: 100,
      custom_fields_max: 5,
      custom_tables_max: 1,
      custom_records_max: 200,
      forms_max: 2,
      form_submissions_per_month: 100,
    },
    features: {
      channel_whatsapp: true, channel_web_chat: true, channel_email: true,
      broadcasts: false, broadcast_scheduling: true, broadcast_recurring: true, automations: true, flows: true, ai_assistant: false,
      public_api: true, mcp: false, outbound_webhooks: true, csv_import: true,
      coexistence: false, custom_connection: false, priority_support: false,
      custom_fields: true, forms: true, forms_advanced: false, ai_tools: false, remove_branding: false,
    },
  },
  {
    id: 'starter',
    name: 'Starter',
    description: 'For small businesses growing their WhatsApp sales.',
    price_monthly: 15000,
    price_quarterly: 40500,
    price_annual: 144000,
    sort_order: 1,
    is_featured: false,
    limits: {
      emails_per_day: 500,
      emails_per_month: 5000,
      whatsapp_connections: 2,
      seats: 5,
      workspaces: 3,
      contacts: 5000,
      messages_per_month: 20000,
      broadcast_recipients_per_month: 5000,
      broadcasts_per_month: 20,
      automations: 10,
      flows: 5,
      pipelines: 3,
      templates: 25,
      quick_replies: 50,
      api_keys: 2,
      webhook_endpoints: 2,
      ai_replies_per_month: 500,
      ai_tokens_per_month: 300_000,
      integrations_max: 3,
      storage_mb: 2000,
      custom_fields_max: 25,
      custom_tables_max: 5,
      custom_records_max: 5000,
      forms_max: 10,
      form_submissions_per_month: 2000,
    },
    features: {
      channel_whatsapp: true, channel_web_chat: true, channel_email: true,
      broadcasts: true, broadcast_scheduling: true, broadcast_recurring: true, automations: true, flows: true, ai_assistant: true,
      public_api: true, mcp: true, outbound_webhooks: true, csv_import: true,
      coexistence: true, custom_connection: false, priority_support: false,
      custom_fields: true, forms: true, forms_advanced: true, ai_tools: true, remove_branding: true,
    },
  },
  {
    id: 'pro',
    name: 'Pro',
    description: 'High volume, many numbers, bring-your-own Meta app.',
    price_monthly: 45000,
    price_quarterly: 121500,
    price_annual: 432000,
    sort_order: 2,
    is_featured: true,
    limits: {
      emails_per_day: 2000,
      emails_per_month: 20000,
      whatsapp_connections: 10,
      seats: 25,
      workspaces: 10,
      contacts: null,
      messages_per_month: null,
      broadcast_recipients_per_month: 100000,
      broadcasts_per_month: null,
      automations: null,
      flows: null,
      pipelines: null,
      templates: null,
      quick_replies: null,
      api_keys: 20,
      webhook_endpoints: 20,
      ai_replies_per_month: 10000,
      ai_tokens_per_month: 2_000_000,
      integrations_max: 20,
      storage_mb: 20000,
      custom_fields_max: null,
      custom_tables_max: null,
      custom_records_max: null,
      forms_max: null,
      form_submissions_per_month: 25000,
    },
    features: {
      channel_whatsapp: true, channel_web_chat: true, channel_email: true,
      broadcasts: true, broadcast_scheduling: true, broadcast_recurring: true, automations: true, flows: true, ai_assistant: true,
      public_api: true, mcp: true, outbound_webhooks: true, csv_import: true,
      coexistence: true, custom_connection: true, priority_support: true,
      custom_fields: true, forms: true, forms_advanced: true, ai_tools: true, remove_branding: true,
    },
  },
]

const url = process.env.NEXT_PUBLIC_SUPABASE_URL
const key = process.env.SUPABASE_SERVICE_ROLE_KEY
if (!url || !key) {
  console.error('Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (e.g. --env-file=.env.local).')
  process.exit(1)
}

const res = await fetch(`${url}/rest/v1/plans?on_conflict=id`, {
  method: 'POST',
  headers: {
    apikey: key,
    // New-style sb_secret_ keys aren't JWTs — sending them as a Bearer
    // token is rejected; legacy service_role JWTs still need it.
    ...(key.startsWith('sb_') ? {} : { Authorization: `Bearer ${key}` }),
    'Content-Type': 'application/json',
    Prefer: 'resolution=merge-duplicates,return=minimal',
  },
  body: JSON.stringify(PLANS),
})
if (!res.ok) {
  console.error(`Seed failed: ${res.status} ${await res.text()}`)
  process.exit(1)
}
console.log(`Done — ${PLANS.length} plans upserted.`)

export {}
