'use client'

import { useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { X } from 'lucide-react'

import { ResourceNote, RefreshButton } from '@/components/automations/resource-select'
import { TagMultiSelect } from '@/components/automations/tag-multi-select'
import { useResource } from '@/components/automations/use-automation-resources'
import { FilterBuilder, SingleValue, type ExtraField } from '@/components/segments/filter-builder'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useAuth } from '@/hooks/use-auth'
import { listTimeZones } from '@/lib/automations/time-of-day'
import { ANSWER_PREFIX, CONDITION_OPERATORS, usesTimeZone } from '@/lib/conditions/fields'
import type { ConditionRules } from '@/lib/conditions/legacy'
import { CHANNEL_IDS } from '@/lib/channels/registry'
import { valueShape } from '@/lib/segments/operators'
import type { FilterRule } from '@/lib/segments/types'
import { cn } from '@/lib/utils'

type Change = (rule: FilterRule) => void

interface Option {
  value: string
  label: string
}

const list = (v: unknown) => (Array.isArray(v) ? (v as string[]) : [])
const text = (v: unknown) => (v == null || Array.isArray(v) ? '' : String(v))

/** Toggle buttons for picking any number of options; a saved one that is gone stays, so it can be removed. */
function Pills({ options, value, onChange }: { options: Option[]; value: string[]; onChange: (v: string[]) => void }) {
  const t = useTranslations('Conditions')
  const shown = [...options, ...value.filter((v) => !options.some((o) => o.value === v)).map((v) => ({ value: v, label: t('unknown') }))]
  return (
    <div className="flex flex-wrap gap-1">
      {shown.map((o) => {
        const on = value.includes(o.value)
        return (
          <button
            key={o.value}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(on ? value.filter((v) => v !== o.value) : [...value, o.value])}
            className={cn('rounded-full border px-2 py-0.5 text-[11px] transition-colors', on ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-muted text-muted-foreground hover:text-foreground')}
          >
            {o.label}
          </button>
        )
      })}
    </div>
  )
}

/** Words or phrases, added with Enter or a comma. */
function Words({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  const t = useTranslations('Conditions')
  const [draft, setDraft] = useState('')
  const add = () => {
    const word = draft.trim()
    if (word && !value.includes(word)) onChange([...value, word])
    setDraft('')
  }
  return (
    <div className="space-y-1">
      {value.length > 0 && (
        <ul className="flex flex-wrap gap-1">
          {value.map((word) => (
            <li key={word} className="flex max-w-full items-center gap-1 rounded-full border border-border bg-muted py-0.5 pl-2 pr-1 text-[11px]">
              <span className="truncate">{word}</span>
              <button type="button" onClick={() => onChange(value.filter((w) => w !== word))} aria-label={t('removeWord', { word })} className="text-muted-foreground hover:text-foreground">
                <X className="h-3 w-3" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <Input
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={add}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ',') {
            e.preventDefault()
            add()
          }
        }}
        placeholder={t('wordPlaceholder')}
        aria-label={t('wordPlaceholder')}
        className="h-8 bg-muted text-xs"
      />
    </div>
  )
}

function textValue(rule: FilterRule, onChange: Change) {
  const shape = valueShape(rule.operator)
  if (shape === 'none') return null
  if (shape === 'list') return <Words value={list(rule.value)} onChange={(value) => onChange({ ...rule, value })} />
  return <Input value={text(rule.value)} onChange={(e) => onChange({ ...rule, value: e.target.value })} className="h-8 bg-muted text-xs" />
}

/**
 * The rules of a condition: the contact filter's builder, with the message, conversation and time added.
 * `answers` are the form answers or saved variables that can be checked; `replies` the buttons that can be tapped.
 */
export function ConditionRulesEditor({
  value,
  onChange,
  answers,
  replies,
  messageFields = false,
}: {
  value: ConditionRules
  onChange: (next: ConditionRules) => void
  answers: string[]
  replies?: Option[]
  /** Message text and email subject, which only automations have. */
  messageFields?: boolean
}) {
  const t = useTranslations('Conditions')
  const locale = useLocale()
  const { accountTimezone } = useAuth()
  const tags = useResource('tags')
  const customFields = useResource('customFields')
  const segments = useResource('segments')
  const members = useResource('members')

  const rulesHave = (field: string) => JSON.stringify(value.filter).includes(`"field":"${field}"`)
  const oneOf = (options: Option[]) =>
    function OneOf(rule: FilterRule, change: Change) {
      return <Pills options={options} value={list(rule.value)} onChange={(v) => change({ ...rule, value: v })} />
    }
  // 4 January 1970 was a Sunday.
  const weekdays = Array.from({ length: 7 }, (_, i) => ({
    value: String(i),
    label: new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' }).format(new Date(Date.UTC(1970, 0, 4 + i))),
  }))

  const message = t('groups.message')
  const conversation = t('groups.conversation')
  const time = t('groups.time')
  const extraFields: ExtraField[] = [
    { key: 'segment', group: t('groups.contact'), label: t('fields.segment'), operators: CONDITION_OPERATORS.segment, editor: oneOf(segments.items.map((s) => ({ value: s.id, label: s.name }))) },
    ...(messageFields
      ? [
          { key: 'msg.text', group: message, label: t('fields.messageText'), operators: CONDITION_OPERATORS.text, editor: textValue },
          { key: 'msg.subject', group: message, label: t('fields.emailSubject'), operators: CONDITION_OPERATORS.text, editor: textValue },
        ]
      : []),
    ...(replies ? [{ key: 'reply', group: message, label: t('fields.reply'), operators: CONDITION_OPERATORS.reply, editor: oneOf(replies) }] : []),
    {
      key: ANSWER_PREFIX,
      group: message,
      label: t('fields.answer'),
      operators: CONDITION_OPERATORS.answer,
      editor: (rule, change) => (
        <div className="space-y-1">
          <Input
            value={rule.field.slice(ANSWER_PREFIX.length)}
            onChange={(e) => change({ ...rule, field: `${ANSWER_PREFIX}${e.target.value.replace(/[^\w-]/g, '')}` })}
            list="condition-answers"
            placeholder={t('answerName')}
            aria-label={t('answerName')}
            className="h-8 bg-muted font-mono text-xs"
          />
          {textValue(rule, change)}
        </div>
      ),
    },
    {
      key: 'channel',
      group: conversation,
      label: t('fields.channel'),
      operators: CONDITION_OPERATORS.channel,
      editor: oneOf(CHANNEL_IDS.map((c) => ({ value: c, label: t(`channels.${c}`) }))),
    },
    {
      key: 'assignee',
      group: conversation,
      label: t('fields.assignee'),
      operators: CONDITION_OPERATORS.assignee,
      operatorLabels: { is_empty: t('nobody'), is_set: t('someone') },
      editor: (rule, change) => (valueShape(rule.operator) === 'none' ? null : oneOf(members.items.map((m) => ({ value: m.user_id, label: m.full_name || m.email || m.user_id })))(rule, change)),
    },
    {
      key: 'time.clock',
      group: time,
      label: t('fields.time'),
      operators: CONDITION_OPERATORS.clock,
      editor: (rule, change) => {
        const [from = '', to = ''] = list(rule.value)
        const set = (next: string[]) => change({ ...rule, value: next })
        return (
          <div className="flex flex-wrap items-center gap-1.5">
            <Input type="time" value={from} onChange={(e) => set([e.target.value, to])} aria-label={t('from')} className="h-8 w-28 bg-muted text-xs" />
            <span className="text-xs text-muted-foreground">–</span>
            <Input type="time" value={to} onChange={(e) => set([from, e.target.value])} aria-label={t('to')} className="h-8 w-28 bg-muted text-xs" />
          </div>
        )
      },
    },
    { key: 'time.weekday', group: time, label: t('fields.weekday'), operators: CONDITION_OPERATORS.weekday, editor: oneOf(weekdays) },
    {
      key: 'time.date',
      group: time,
      label: t('fields.date'),
      operators: CONDITION_OPERATORS.date_now,
      editor: (rule, change) => {
        if (valueShape(rule.operator) !== 'pair') return <SingleValue kind="date" value={text(rule.value)} onChange={(v) => change({ ...rule, value: v })} />
        const [from = '', to = ''] = list(rule.value)
        return (
          <div className="flex flex-wrap items-center gap-1.5">
            <SingleValue kind="date" value={from} onChange={(v) => change({ ...rule, value: [v, to] })} />
            <SingleValue kind="date" value={to} onChange={(v) => change({ ...rule, value: [from, v] })} />
          </div>
        )
      },
    },
  ]

  const zone = value.timezone ?? accountTimezone
  const loading = [tags, customFields, segments, members].some((r) => r.loading)
  const reload = () => [tags, customFields, segments, members].forEach((r) => r.reload())

  return (
    <div className="space-y-2">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <FilterBuilder
            value={value.filter}
            onChange={(filter) => onChange({ ...value, filter })}
            customFields={customFields.items.filter((f) => !f.table_id && !(f as { archived_at?: string | null }).archived_at)}
            tags={tags.items}
            extraFields={extraFields}
            contactGroupLabel={t('groups.contact')}
            renderTags={(ids, change) => <TagMultiSelect value={ids} onChange={change} />}
          />
        </div>
        <RefreshButton resource={{ loading, reload }} />
      </div>
      <datalist id="condition-answers">
        {answers.map((a) => (
          <option key={a} value={a} />
        ))}
      </datalist>
      {rulesHave('segment') && <ResourceNote resource={segments} empty={segments.items.length === 0} emptyText={t('noSegments')} createHref="/contacts" />}
      {rulesHave('reply') && replies?.length === 0 && <p className="text-[11px] text-muted-foreground">{t('noReplies')}</p>}
      {usesTimeZone(value.filter) && (
        <div>
          <span className="mb-1 block text-xs font-medium text-muted-foreground">{t('timezone')}</span>
          <Select value={zone} onValueChange={(v) => v && onChange({ ...value, timezone: v })}>
            <SelectTrigger className="h-8 w-full bg-muted text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="max-h-72">
              {listTimeZones(zone).map((z) => (
                <SelectItem key={z} value={z}>
                  {z}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
    </div>
  )
}
