// Turns a send-template step's mappings into the values for one contact.
import type { SupabaseClient } from '@supabase/supabase-js'
import { loadResolveData, resolveVariable, variableKeys, type VariableMapping } from '@/lib/broadcasts/params'
import { resolveTemplateRow } from '@/lib/whatsapp/template-body'
import type { Contact, MessageTemplate, SendTemplateStepConfig } from '@/types'
import { stepMappings, templateSlots } from './template-slots'

export interface TemplateValues {
  params: string[]
  headerText?: string
  buttonParams?: Record<number, string>
}

export async function resolveTemplateValues(
  db: SupabaseClient,
  input: {
    accountId: string
    contactId: string
    cfg: SendTemplateStepConfig
    /** Fills {{message.text}} and {{vars.x}} in typed values. */
    fill: (text: string) => string
  },
): Promise<TemplateValues> {
  const { accountId, contactId, cfg, fill } = input
  const { row, language } = await resolveTemplateRow(db, accountId, cfg.template_name, cfg.language, cfg.whatsapp_config_id ?? null)
  const bodyMappings = cfg.variable_mappings ?? {}
  // Without a local copy of the template, the mappings' own keys are all there is to order by.
  const slots = row ? templateSlots(row as unknown as MessageTemplate) : null

  const { data: contact } = await db.from('contacts').select('*').eq('id', contactId).eq('account_id', accountId).maybeSingle()
  if (!contact) throw new Error('Contact not found')

  const variables = Object.fromEntries(stepMappings(cfg))
  const data = await loadResolveData(db, { accountId, contactIds: [contactId], language, variables })

  const value = (label: string, mapping: VariableMapping | undefined): string => {
    const typed = mapping?.type === 'static' ? { ...mapping, value: fill(mapping.value) } : mapping
    const out = typed ? resolveVariable(typed, contact as Contact, data) : ''
    if (!out) throw new Error(`No value for ${label} in template "${cfg.template_name}"`)
    return out
  }

  const params = (slots?.body ?? variableKeys(bodyMappings)).map((key) => value(`{{${key}}}`, bodyMappings[key]))
  const headerText = (slots ? slots.header : cfg.header_mapping) ? value('the header', cfg.header_mapping) : undefined
  const buttonKeys = slots?.buttons ?? Object.keys(cfg.button_mappings ?? {}).map(Number)
  const buttonParams = buttonKeys.length
    ? Object.fromEntries(buttonKeys.map((i) => [i, value(`button ${i + 1}`, cfg.button_mappings?.[String(i)])]))
    : undefined

  return { params, headerText, buttonParams }
}
