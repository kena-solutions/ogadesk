import type { SupabaseClient } from '@supabase/supabase-js'

import { DATE_TIME_KEYS } from '@/lib/broadcasts/smart-values'

import { paramTag, parseParamTag, PARAM_KEY } from './params'
import { parseTag } from './variable-tags'

// What a template can really be personalised with, told to the AI writers (email, SMS, WhatsApp) from the workspace's
// own data, and a check that holds their answers to it. A value the sending system passes in is a Parameter,
// written {{param.otp_code}}; everything about the person comes from a contact tag, a real custom field or another
// real source. Anything else the model writes is repaired or removed, never left as a tag nobody can fill.

export interface CatalogField { name: string; type?: string }
export interface PersonalizeCatalog { customFields: CatalogField[]; tags: string[] }

/** Contact details a template can use, written as {{name}}: the same list the Personalize dialog offers. */
export const CONTACT_TAGS = ['first_name', 'last_name', 'name', 'phone', 'email', 'company'] as const

const clean = (v: unknown, max = 40) => (typeof v === 'string' ? v.replace(/["{}|\n\r\\<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '')

/** The workspace's custom fields and tags (names only), for the AI. */
export async function loadPersonalizeCatalog(db: SupabaseClient, accountId: string): Promise<PersonalizeCatalog> {
  const [fields, tags] = await Promise.all([
    db.from('custom_fields').select('field_name, field_type').eq('account_id', accountId).limit(40),
    db.from('tags').select('name').eq('account_id', accountId).limit(40),
  ])
  return {
    customFields: ((fields.data ?? []) as { field_name: string | null; field_type?: string | null }[]).map((f) => ({ name: clean(f.field_name), type: f.field_type ?? undefined })).filter((f) => f.name),
    tags: ((tags.data ?? []) as { name: string | null }[]).map((t) => clean(t.name)).filter(Boolean),
  }
}

/** The one block of personalisation instructions the email and SMS writers embed. */
export function catalogPrompt(c: PersonalizeCatalog, opts: { transactional: boolean | 'auto'; knownParams?: string[] }): string {
  const dates = DATE_TIME_KEYS.filter((k) => !['date_in', 'days_until'].includes(k)).map((k) => `{{date: ${k}}}`).join(', ')
  const lines = [
    'Personalisation. Tags are written exactly like these and may sit inside any text, title, button label, subject or preview text. These are the ONLY tags that exist:',
    `- The contact: ${CONTACT_TAGS.map((f) => `{{${f}}}`).join(', ')}. Always give them a fallback with | default: "...", for example {{first_name | default: "there"}}. Also {{business_name}} (the business) and {{teammate_name | default: "our team"}} (the teammate on the conversation).`,
    c.customFields.length
      ? `- A contact custom field: {{custom: "Field name" | default: "..."}}. The workspace's fields, use only these exact names: ${c.customFields.map((f) => `"${f.name}"${f.type === 'date' || f.type === 'datetime' ? ' (a date: add | as: date)' : ''}`).join(', ')}.`
      : '- This workspace has no custom fields: never write {{custom: ...}}.',
    `- Dates: ${dates}.`,
    '- Rotating text: {{rotate: turns | "first" | "second"}} (a different one each run)' + (c.tags.length ? `, or by contact tag: {{rotate: tag "TagName" | "for tagged" | "for the rest"}} using only these tags: ${c.tags.map((t) => `"${t}"`).join(', ')}.` : '.'),
  ]
  if (opts.transactional) {
    const auto = opts.transactional === 'auto'
    const known = opts.knownParams?.length ? ` The template already uses: ${opts.knownParams.map((k) => `{{param.${k}}}`).join(', ')}; reuse those names.` : ''
    lines.push(
      (auto ? '- If you choose the transactional category: ' : '- ') + 'This message is sent by the owner\'s own system through an API. Anything the sending system passes per message (a code, order number, amount, tracking link, expiry time, name on the order) is a PARAMETER, written exactly {{param.snake_case_name}}, for example {{param.otp_code}} or {{param.order_id | default: "your order"}}. A parameter is ALWAYS written with the param. prefix and lowercase letters, digits and _ (max 32): never {{otp_code}}, {{code}} or {{ OTP }}. Never use a [PLACEHOLDER]. A button link that changes per message is a parameter too, written exactly like {{param.reset_link}}.' +
        known +
        ' List every parameter you used in the answer\'s "params" with a realistic example, for example "params":[{"key":"otp_code","sample":"482910"}] (at most 8).',
      '- Everything about the person (their name, email, phone, company, a field) is NOT a parameter: use the contact tags above, which are filled from the contact the owner\'s system names.',
      ...(auto ? ['- If you choose the marketing category: this message is sent to many contacts. Never use {{param.*}} tags, and leave "params" empty.'] : []),
    )
  } else {
    lines.push('- This message is sent to many contacts. Never use {{param.*}} tags; for a detail you cannot know, write around it instead of using a placeholder.')
  }
  lines.push('- Never invent other tags, never nest tags, and never write a bare name in braces such as {{code}}. Do not use a tag where plain words would do.')
  return lines.join('\n')
}

/** The sources the WhatsApp writer may give a variable, from the same data. */
export function whatsappSourcesPrompt(c: PersonalizeCatalog): string {
  return [
    `- A variable's "source" is one of: ${CONTACT_TAGS.join(', ')} (the contact)${c.customFields.length ? `; "custom" with "field" set to one of these exact names: ${c.customFields.map((f) => `"${f.name}"`).join(', ')}` : ' (this workspace has no custom fields, so never use custom)'}; or "param".`,
    '- Everything about the person (name, phone, email, company, a field) uses a contact source or "custom", never "param".',
    '- "param" is a value the owner\'s system passes in when it sends the message (an order number, amount, one-time code, date, link, time), written as a snake_case "key" such as "otp_code" or "order_id". In a Utility template, anything that is not about the person MUST be "param". In a Marketing template use "param" only for one fixed value that is the same for everyone.',
  ].join('\n')
}

const BARE = /^([a-z][a-z0-9_]{0,31})\s*(?:\|\s*default:\s*"([^"{}|\\<>\r\n]{0,40})"\s*)?$/
const PARAMISH = /^params?\s*[.:]\s*([a-zA-Z][a-zA-Z0-9_]{0,31})\s*(?:\|\s*default:\s*"([^"{}|\\<>\r\n]{0,40})"\s*)?$/

export interface FixOptions {
  /** A message the owner's system sends (parameters allowed). */
  transactional: boolean
  /** The workspace's custom field names; when given, a {{custom: "x"}} for another name is removed. */
  customFields?: string[]
  /** WhatsApp: positional {{1}} stay. */
  keepPositional?: boolean
}

/**
 * Holds the tags in a model-written text to what exists. A good tag stays. A parameter stays only in a transactional
 * message. A bare name such as {{otp_code}} becomes {{param.otp_code}} in a transactional message and goes in a
 * marketing one. A custom field the workspace does not have, and anything else, is removed.
 */
export function fixTags(text: string, opts: FixOptions): string {
  const fields = opts.customFields?.map((f) => f.toLowerCase())
  const out = text.replace(/\{\{([^{}<>]{1,1500})\}\}/g, (all, raw: string) => {
    const inner = raw.replace(/&quot;/g, '"').replace(/&nbsp;/g, ' ').trim()
    if (opts.keepPositional && /^\d{1,2}$/.test(inner)) return all
    const param = parseParamTag(inner)
    if (param) return opts.transactional ? all : ''
    const parsed = parseTag(inner)
    if (parsed) {
      if (parsed.type === 'custom_field' && fields && !fields.includes(parsed.value.toLowerCase())) return ''
      return all
    }
    const loose = inner.match(PARAMISH) ?? inner.match(BARE)
    if (loose && opts.transactional) {
      const key = loose[1]!.toLowerCase()
      if (PARAM_KEY.test(key)) return paramTag(key, loose[2])
    }
    return ''
  })
  return out === text ? text : out.replace(/ {2,}/g, ' ')
}
