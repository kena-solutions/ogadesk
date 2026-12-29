// The texts an automation sends (a message; the body, header and footer of buttons and lists), filled for one run: what the run carries ({{message.text}}, {{vars.x}}) and
// the Personalize tags an email or SMS template can use (contact details, custom fields, dates, business,
// rotating text). One pass, so a tag typed by a customer inside a value is never filled in turn.

import type { SupabaseClient } from '@supabase/supabase-js'

import { loadTagValues } from '@/lib/templates/tag-values'
import { ANY_TAG, isBasicTag, parseTag, tagKey } from '@/lib/templates/variable-tags'
import { fillVariables, type TemplateVariable } from '@/lib/templates/variables'
import type { InteractiveMessagePayload } from '@/lib/whatsapp/interactive'
import { INTERACTIVE_LIMITS } from '@/lib/whatsapp/meta-api'
import type { Contact } from '@/types'

/** A value the run itself carries: {{message.text}} or {{vars.key}}. */
const RUN_TAG = /^\s*(message|vars)\.(\w+)\s*$/

export interface RunValues {
  message_text?: string | null
  vars?: Record<string, unknown> | null
}

const needsContact = (text: string) => [...text.matchAll(ANY_TAG)].some(([tag, inner]) => isBasicTag(tag) || !!parseTag(inner!))

export async function fillMessageText(
  db: SupabaseClient,
  input: { accountId: string; contactId: string; text: string; context: RunValues },
): Promise<string> {
  const { accountId, contactId, text, context } = input

  let contact: Contact | null = null
  let rich: Record<string, string> = {}
  if (needsContact(text)) {
    const { data } = await db.from('contacts').select('id, name, email, phone, company').eq('id', contactId).eq('account_id', accountId).maybeSingle()
    contact = (data as Contact | null) ?? ({ id: contactId } as Contact)
    rich = await loadTagValues(db, { accountId, contact, sources: [text] })
  }
  const name = contact?.name?.trim() ?? ''
  const basic: Partial<Record<TemplateVariable, string>> = { name, first_name: name.split(/\s+/)[0] ?? '', email: contact?.email ?? '', phone: contact?.phone ?? '' }

  return text.replace(ANY_TAG, (tag, inner: string) => {
    const run = inner.match(RUN_TAG)
    if (run) {
      if (run[1] === 'vars') return String(context.vars?.[run[2]!] ?? '')
      return run[2] === 'text' ? String(context.message_text ?? '') : ''
    }
    if (isBasicTag(tag)) return fillVariables(tag, basic)
    if (parseTag(inner)) return rich[tagKey(inner)] ?? ''
    // As before: an unknown name is left out, anything else is not ours to change.
    return /^\s*[\w.]+\s*$/.test(inner) ? '' : tag
  })
}

/** A buttons or list message with its body, header and footer filled, cut to what WhatsApp takes. Labels stay as written. */
export async function fillInteractive<T extends InteractiveMessagePayload>(
  db: SupabaseClient,
  input: { accountId: string; contactId: string; payload: T; context: RunValues },
): Promise<T> {
  const { payload, ...run } = input
  const fill = async (text: string | undefined, max: number) =>
    text ? (await fillMessageText(db, { ...run, text })).slice(0, max) : text
  const [body, header, footer] = await Promise.all([
    fill(payload.body, INTERACTIVE_LIMITS.bodyMaxLength),
    fill(payload.header, INTERACTIVE_LIMITS.headerTextMaxLength),
    fill(payload.footer, INTERACTIVE_LIMITS.footerMaxLength),
  ])
  return { ...payload, body: body ?? '', ...(header === undefined ? {} : { header }), ...(footer === undefined ? {} : { footer }) }
}
