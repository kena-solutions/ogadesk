// The values a WhatsApp template needs, and what an automation step has set for them.
import type { VariableMapping } from '@/lib/broadcasts/params'
import { extractTemplateVariables } from '@/lib/whatsapp/template-validators'
import type { MessageTemplate, SendTemplateStepConfig } from '@/types'

export interface TemplateSlots {
  /** Body variable keys, in the order send values are matched to them. */
  body: string[]
  /** The variable in a text header, if there is one. */
  header: string | null
  /** Positions of link buttons whose address has a variable. */
  buttons: number[]
}

export function templateSlots(template: Pick<MessageTemplate, 'body_text' | 'header_type' | 'header_content' | 'buttons'>): TemplateSlots {
  return {
    body: extractTemplateVariables(template.body_text ?? ''),
    header: template.header_type === 'text' ? (extractTemplateVariables(template.header_content ?? '')[0] ?? null) : null,
    buttons: (template.buttons ?? []).flatMap((b, i) => (b.type === 'URL' && extractTemplateVariables(b.url).length > 0 ? [i] : [])),
  }
}

/** Every mapping on the step, named for error messages: {{1}}, header, button 2. */
export function stepMappings(cfg: Partial<SendTemplateStepConfig>): [string, VariableMapping][] {
  return [
    ...Object.entries(cfg.variable_mappings ?? {}).map(([key, m]): [string, VariableMapping] => [`{{${key}}}`, m]),
    ...(cfg.header_mapping ? [['header', cfg.header_mapping] as [string, VariableMapping]] : []),
    ...Object.entries(cfg.button_mappings ?? {}).map(([i, m]): [string, VariableMapping] => [`button ${Number(i) + 1}`, m]),
  ]
}
