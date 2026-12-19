// The integrations catalog: every tile on /integrations. One entry per integration, grouped by category.
// `status: 'available'` ones can be connected today; `coming_soon` ones are listed (greyed, with a setup
// guide on their detail page) so the catalog shows where the product is going.
// Display copy lives in messages/*.json under `Integrations.catalog.<id>` (description + setup steps);
// brand names are not translated.

import type { FeatureId } from '@/lib/features/use-cases'

export const CATEGORIES = [
  'channels',
  'all',
  'ai',
  'productivity',
  'developer',
  'sales_crm',
  'advertising',
  'commerce',
  'payments',
  'sms',
] as const
export type CatalogCategory = (typeof CATEGORIES)[number]
export type RealCategory = Exclude<CatalogCategory, 'all'>

export type FallbackIcon = 'chat' | 'card' | 'plug' | 'globe' | 'webhook' | 'key' | 'phone' | 'video' | 'sparkles' | 'sheet' | 'hash' | 'building' | 'cart' | 'send' | 'users'

export interface CatalogItem {
  id: string
  name: string
  category: RealCategory
  /** Key in BRAND_ICONS (src/lib/integrations/brand-icons.ts). */
  brand?: string
  /** Used when there is no brand mark. */
  fallback?: FallbackIcon
  /** Tint for the fallback icon (hex without #). */
  color?: string
  status: 'available' | 'coming_soon'
  /** An existing `integrations.kind` this entry creates. */
  kind?: 'google_calendar' | 'google_contacts' | 'paystack' | 'mcp' | 'http' | 'meta_ads' | 'tiktok_ads' | 'meta_conversions' | 'tiktok_conversions'
  /** Use-case gate (src/lib/features/use-cases.ts); omitted = always listed. */
  feature?: FeatureId
  /** Where "Connect" goes when it is not an `integrations` kind. */
  href?: string
}

export const CATALOG: CatalogItem[] = [
  // Channels
  { id: 'whatsapp', name: 'WhatsApp', category: 'channels', brand: 'whatsapp', status: 'available', href: '/settings?tab=whatsapp' },
  { id: 'web_chat', name: 'Website Chat', category: 'channels', fallback: 'chat', color: '7c3aed', status: 'available', href: '/forms' },
  { id: 'email', name: 'Email', category: 'channels', fallback: 'send', color: '2563eb', status: 'available', href: '/settings?tab=email' },
  { id: 'facebook_page', name: 'Facebook Page', category: 'channels', brand: 'facebook', status: 'coming_soon' },
  { id: 'instagram', name: 'Instagram', category: 'channels', brand: 'instagram', status: 'coming_soon' },
  { id: 'telegram', name: 'Telegram', category: 'channels', brand: 'telegram', status: 'coming_soon' },

  // A.I.
  { id: 'claude', name: 'Claude', category: 'ai', brand: 'claude', status: 'coming_soon' },
  { id: 'openai', name: 'OpenAI', category: 'ai', fallback: 'sparkles', color: '10a37f', status: 'coming_soon' },
  { id: 'gemini', name: 'Google Gemini', category: 'ai', brand: 'googlegemini', status: 'coming_soon' },
  { id: 'deepseek', name: 'DeepSeek', category: 'ai', brand: 'deepseek', status: 'coming_soon' },

  // Productivity
  { id: 'google_calendar', name: 'Google Calendar', category: 'productivity', brand: 'googlecalendar', status: 'available', kind: 'google_calendar' },
  { id: 'google_contacts', name: 'Google Contacts', category: 'productivity', fallback: 'users', color: '4285f4', status: 'available', kind: 'google_contacts', feature: 'card.googleContacts' },
  { id: 'google_sheets', name: 'Google Sheets', category: 'productivity', brand: 'googlesheets', status: 'coming_soon' },
  { id: 'slack', name: 'Slack', category: 'productivity', fallback: 'hash', color: '4a154b', status: 'coming_soon' },
  { id: 'zoom', name: 'Zoom', category: 'productivity', brand: 'zoom', status: 'coming_soon' },

  // Developer
  { id: 'mcp', name: 'MCP server', category: 'developer', fallback: 'plug', status: 'available', kind: 'mcp' },
  { id: 'http', name: 'HTTP action', category: 'developer', fallback: 'globe', status: 'available', kind: 'http' },
  { id: 'webhooks', name: 'Webhooks', category: 'developer', fallback: 'webhook', status: 'available', href: '/settings?tab=webhooks' },
  { id: 'api_keys', name: 'API keys', category: 'developer', fallback: 'key', status: 'available', href: '/settings?tab=api' },

  // Sales & CRM
  { id: 'hubspot', name: 'HubSpot', category: 'sales_crm', brand: 'hubspot', status: 'coming_soon' },
  { id: 'zapier', name: 'Zapier', category: 'sales_crm', brand: 'zapier', status: 'coming_soon' },

  // Advertising (ads data first, then conversions)
  { id: 'meta_ads', name: 'Meta Ads', category: 'advertising', brand: 'meta', status: 'available', kind: 'meta_ads', feature: 'card.metaAds' },
  { id: 'meta_conversion_leads', name: 'Meta Conversion Leads', category: 'advertising', brand: 'facebook', status: 'available', kind: 'meta_conversions', feature: 'card.conversions' },
  { id: 'tiktok_ads', name: 'TikTok Ads', category: 'advertising', brand: 'tiktok', status: 'available', kind: 'tiktok_ads' },
  { id: 'tiktok_conversions', name: 'TikTok Conversions', category: 'advertising', brand: 'tiktok', status: 'available', kind: 'tiktok_conversions', feature: 'card.conversions' },
  { id: 'google_ads', name: 'Google Ads', category: 'advertising', brand: 'googleads', status: 'coming_soon' },
  { id: 'google_conversions', name: 'Google Conversions', category: 'advertising', brand: 'google', status: 'coming_soon' },

  // Commerce
  { id: 'shopify', name: 'Shopify', category: 'commerce', brand: 'shopify', status: 'coming_soon' },
  { id: 'woocommerce', name: 'WooCommerce', category: 'commerce', brand: 'woocommerce', status: 'coming_soon' },

  // Payments
  { id: 'paystack', name: 'Paystack', category: 'payments', fallback: 'card', color: '00c3f7', status: 'available', kind: 'paystack' },
  { id: 'flutterwave', name: 'Flutterwave', category: 'payments', fallback: 'card', color: 'f5a623', status: 'coming_soon' },
  { id: 'stripe', name: 'Stripe', category: 'payments', brand: 'stripe', status: 'coming_soon' },
  { id: 'paypal', name: 'PayPal', category: 'payments', brand: 'paypal', status: 'coming_soon' },
  { id: 'mercadopago', name: 'Mercado Pago', category: 'payments', brand: 'mercadopago', status: 'coming_soon' },

  // SMS
  { id: 'sms_http', name: 'Custom HTTP gateway', category: 'sms', fallback: 'webhook', status: 'coming_soon' },
  { id: 'plivo', name: 'Plivo', category: 'sms', fallback: 'phone', color: '43b02a', status: 'coming_soon' },
  { id: 'twilio', name: 'Twilio', category: 'sms', fallback: 'phone', color: 'f22f46', status: 'coming_soon' },
]

export function catalogItem(id: string): CatalogItem | undefined {
  return CATALOG.find((i) => i.id === id)
}

export function countsByCategory(items: CatalogItem[] = CATALOG): Record<CatalogCategory, number> {
  const out = Object.fromEntries(CATEGORIES.map((c) => [c, 0])) as Record<CatalogCategory, number>
  for (const i of items) {
    out[i.category] += 1
    out.all += 1
  }
  return out
}
