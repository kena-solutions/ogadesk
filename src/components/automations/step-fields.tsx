'use client'

import { useEffect } from 'react'
import { useTranslations } from 'next-intl'

import { VariableMappingCard } from '@/components/broadcasts/variable-mapping-card'
import { useFeatureGate } from '@/hooks/use-feature-gate'
import { connectionName } from '@/hooks/use-whatsapp-connections'
import { templateSlots, type TemplateSlots } from '@/lib/automations/template-slots'
import type { VariableMapping } from '@/lib/broadcasts/params'
import type { MessageTemplate, SendTemplateStepConfig } from '@/types'
import { ResourceSelect } from './resource-select'
import { useResource, type EmailFrom } from './use-automation-resources'

type Config = Record<string, unknown>

export function FieldBlock({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="mb-2 last:mb-0">
      <label className="mb-1 block text-xs font-medium text-muted-foreground">{label}</label>
      {children}
    </div>
  )
}

/** "Send from" for a WhatsApp step; unset = the number the conversation is on. Hidden with no number connected. */
export function WhatsAppFromField({ value, onChange }: { value: string; onChange: (v: string | null) => void }) {
  const t = useTranslations('Automations.builder')
  const numbers = useResource('whatsappNumbers')
  if (numbers.loaded && !numbers.failed && numbers.items.length === 0 && !value) return null
  return (
    <FieldBlock label={t('config.sendFrom')}>
      <ResourceSelect
        resource={numbers}
        value={value}
        onChange={(v) => onChange(v || null)}
        label={t('config.sendFrom')}
        placeholder={t('config.sendFromConversation')}
        options={numbers.items.map((c) => ({
          value: c.id,
          label: c.display_phone_number && connectionName(c) !== c.display_phone_number ? `${connectionName(c)} (${c.display_phone_number})` : connectionName(c),
        }))}
      />
    </FieldBlock>
  )
}

const fromLabel = (f: EmailFrom) => (f.name ? `${f.name} <${f.address}>` : f.address)

/** Template and From for an email step. */
export function EmailStepFields({ config, onChange }: { config: Config; onChange: (patch: Config) => void }) {
  const t = useTranslations('Automations.builder')
  const templates = useResource('emailTemplates')
  const from = useResource('emailFrom')
  const templateId = (config.template_id as string) ?? ''
  const template = templates.items.find((x) => x.id === templateId)
  const senderId = (config.email_sender_id as string) ?? ''
  const mailboxId = (config.mailbox_id as string) ?? ''
  const value = senderId ? `sender:${senderId}` : mailboxId ? `mailbox:${mailboxId}` : ''
  // The same order the send uses: the template's sender, then its mailbox, then the first mailbox.
  const fallback =
    from.items.find((f) => f.kind === 'sender' && f.id === template?.email_sender_id) ??
    from.items.find((f) => f.kind === 'mailbox' && f.id === template?.mailbox_id) ??
    from.items.find((f) => f.kind === 'mailbox')

  return (
    <>
      <FieldBlock label={t('templates.templateLabel')}>
        <ResourceSelect
          resource={templates}
          value={templateId}
          onChange={(v) => onChange({ template_id: v })}
          label={t('templates.templateLabel')}
          placeholder={t('templates.select')}
          options={templates.items.map((x) => ({ value: x.id, label: x.name }))}
          emptyText={t('resource.noEmailTemplates')}
          createHref="/message-templates/email"
        />
      </FieldBlock>
      <FieldBlock label={t('from.label')}>
        <ResourceSelect
          resource={from}
          value={value}
          onChange={(v) => {
            const [kind, id] = v.split(':')
            onChange({ email_sender_id: kind === 'sender' ? id : undefined, mailbox_id: kind === 'mailbox' ? id : undefined })
          }}
          label={t('from.label')}
          placeholder={template && fallback ? t('from.templateDefault', { from: fromLabel(fallback) }) : t('from.templateSender')}
          options={from.items.map((f) => ({ value: `${f.kind}:${f.id}`, label: fromLabel(f), group: t(f.kind === 'sender' ? 'from.senders' : 'from.mailboxes') }))}
          emptyText={t('from.noEmail')}
          createHref="/settings?tab=email"
        />
      </FieldBlock>
      <p className="text-xs text-muted-foreground">{t('templates.emailStepHint')}</p>
    </>
  )
}

/** Template and From for an SMS step. */
export function SmsStepFields({ config, onChange }: { config: Config; onChange: (patch: Config) => void }) {
  const t = useTranslations('Automations.builder')
  const templates = useResource('smsTemplates')
  const senders = useResource('smsSenders')
  return (
    <>
      <FieldBlock label={t('templates.templateLabel')}>
        <ResourceSelect
          resource={templates}
          value={(config.template_id as string) ?? ''}
          onChange={(v) => onChange({ template_id: v })}
          label={t('templates.templateLabel')}
          placeholder={t('templates.select')}
          options={templates.items.map((x) => ({ value: x.id, label: x.name }))}
          emptyText={t('resource.noSmsTemplates')}
          createHref="/message-templates/sms"
        />
      </FieldBlock>
      <FieldBlock label={t('from.label')}>
        <ResourceSelect
          resource={senders}
          value={(config.sender_id as string) ?? ''}
          onChange={(v) => onChange({ sender_id: v || undefined })}
          label={t('from.label')}
          placeholder={senders.items[0] ? t('from.platformDefault', { name: senders.items[0].value }) : t('from.default')}
          options={senders.items.map((s) => ({ value: s.id, label: s.value }))}
          emptyText={t('from.noSms')}
        />
      </FieldBlock>
      <p className="text-xs text-muted-foreground">{t('templates.smsStepHint')}</p>
    </>
  )
}

const BLANK: VariableMapping = { type: 'static', value: '' }

/** The mappings a step needs for a template, keeping what is already set (including values set through the API). */
function mappingsFor(cfg: Partial<SendTemplateStepConfig>, slots: TemplateSlots) {
  const body = (key: string): VariableMapping => cfg.variable_mappings?.[key] ?? (cfg.variables?.[key] ? { type: 'static', value: cfg.variables[key] } : BLANK)
  return {
    variables: undefined,
    variable_mappings: slots.body.length ? Object.fromEntries(slots.body.map((key) => [key, body(key)])) : undefined,
    header_mapping: slots.header ? (cfg.header_mapping ?? BLANK) : undefined,
    button_mappings: slots.buttons.length ? Object.fromEntries(slots.buttons.map((i) => [String(i), cfg.button_mappings?.[String(i)] ?? BLANK])) : undefined,
  }
}

const NONE: TemplateSlots = { body: [], header: null, buttons: [] }

/** Approved WhatsApp template, its text, and what each of its variables becomes. */
export function SendTemplateFields({ config, onChange }: { config: Config; onChange: (patch: Config) => void }) {
  const t = useTranslations('Automations.builder')
  const smart = useFeatureGate()('action.smartVariables')
  const templates = useResource('whatsappTemplates')
  const customFields = useResource('customFields')
  const tags = useResource('tags')
  const cfg = config as Partial<SendTemplateStepConfig>

  // Name and language together: the same name can be approved in several languages.
  const key = (name: string, language?: string) => `${name}::${language || 'en_US'}`
  const current = cfg.template_name ? key(cfg.template_name, cfg.language) : ''
  const byKey = new Map<string, MessageTemplate>()
  for (const row of templates.items) {
    // Each number has its own copy; the one being sent from wins.
    const k = key(row.name, row.language)
    if (!byKey.has(k) || row.whatsapp_config_id === cfg.whatsapp_config_id) byKey.set(k, row)
  }
  const template = byKey.get(current)
  const slots = template ? templateSlots(template) : NONE
  const slotCount = slots.body.length + slots.buttons.length + (slots.header ? 1 : 0)
  const unset = !cfg.variable_mappings && !cfg.header_mapping && !cfg.button_mappings && !cfg.variables

  // A step saved with a template but no values gets the empty ones, so turning the automation on asks for them.
  useEffect(() => {
    if (slotCount > 0 && unset) onChange(mappingsFor(cfg, slots))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current, slotCount, unset])

  const set = (patch: Partial<SendTemplateStepConfig>) => onChange({ ...mappingsFor(cfg, slots), ...patch })
  const card = (label: string, mapping: VariableMapping, change: (m: VariableMapping) => void) => (
    <VariableMappingCard
      key={label}
      placeholder={label}
      mapping={mapping}
      onChange={change}
      language={template?.language ?? 'en_US'}
      customFields={customFields.items}
      loadingFields={customFields.loading}
      tags={tags.items}
      smart={smart}
    />
  )
  const values = mappingsFor(cfg, slots)

  return (
    <>
      <FieldBlock label={t('templates.templateLabel')}>
        <ResourceSelect
          resource={templates}
          value={current}
          onChange={(v) => {
            const next = byKey.get(v)
            onChange({
              template_name: next?.name ?? '',
              language: next?.language ?? 'en_US',
              // The previous template's values mean nothing for this one.
              ...mappingsFor({}, next ? templateSlots(next) : NONE),
            })
          }}
          label={t('templates.templateLabel')}
          placeholder={t('templates.select')}
          options={[...byKey].map(([value, row]) => ({ value, label: `${row.name} (${row.language || 'en_US'})` }))}
          emptyText={t('resource.noWhatsAppTemplates')}
          createHref="/message-templates"
        />
      </FieldBlock>
      {template && (
        <div className="mb-2 space-y-1 rounded-md border border-border bg-muted/50 px-3 py-2 text-xs">
          {template.header_type === 'text' && template.header_content && <p className="font-semibold text-foreground">{template.header_content}</p>}
          <p className="whitespace-pre-wrap break-words text-foreground">{template.body_text}</p>
          {template.footer_text && <p className="text-muted-foreground">{template.footer_text}</p>}
        </div>
      )}
      {slotCount > 0 && (
        <div className="mb-2 space-y-2">
          <p className="text-xs font-medium text-muted-foreground">{t('templates.variables')}</p>
          {slots.header &&
            card(t('templates.headerVariable', { variable: `{{${slots.header}}}` }), values.header_mapping ?? BLANK, (header_mapping) => set({ header_mapping }))}
          {slots.body.map((k) =>
            card(`{{${k}}}`, values.variable_mappings?.[k] ?? BLANK, (m) => set({ variable_mappings: { ...values.variable_mappings, [k]: m } })),
          )}
          {slots.buttons.map((i) =>
            card(t('templates.buttonVariable', { button: template?.buttons?.[i]?.text ?? String(i + 1) }), values.button_mappings?.[String(i)] ?? BLANK, (m) =>
              set({ button_mappings: { ...values.button_mappings, [String(i)]: m } }),
            ),
          )}
          <p className="text-[11px] text-muted-foreground">{t.raw('templates.valueHint')}</p>
        </div>
      )}
    </>
  )
}
