'use client';

import { Plus, X } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import type { DateFormat, RotateMode, VariableMapping } from '@/lib/broadcasts/params';
import { DATE_TIME_KEYS, nameFallback, type DateTimeKey } from '@/lib/broadcasts/smart-values';
import type { CustomField, Tag } from '@/types';

const inputClass = 'border-border bg-muted text-foreground placeholder:text-muted-foreground';

const BASIC_FIELDS = ['name', 'phone', 'email'] as const;
const SMART_FIELDS = ['first_name', 'last_name', 'name', 'phone', 'email', 'company'] as const;
const NAME_FIELDS = ['first_name', 'last_name', 'name'];
const ROTATE_MODES: RotateMode[] = ['turns', 'weekday', 'tag'];
const MAX_WORDINGS = 5;

const isDateField = (f: CustomField | undefined) => f?.field_type === 'date' || f?.field_type === 'datetime';

interface Option {
  value: string;
  label: string;
}

function Picker({ value, options, placeholder, onChange }: { value: string; options: Option[]; placeholder?: string; onChange: (v: string) => void }) {
  return (
    <Select items={options} value={value || null} onValueChange={(v) => onChange((v as string | null) ?? '')}>
      <SelectTrigger className="w-full border-border bg-muted text-foreground">
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent className="border-border bg-popover">
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <span className="mb-1.5 block text-xs font-medium text-muted-foreground">{label}</span>
      {children}
    </div>
  );
}

interface Props {
  placeholder: string;
  mapping: VariableMapping;
  onChange: (mapping: VariableMapping) => void;
  /** The template's language, for the suggested name fallback. */
  language: string;
  customFields: CustomField[];
  loadingFields: boolean;
  tags: Tag[];
  /** Date & time, business and rotating values, and fallbacks. */
  smart: boolean;
  /** An email or SMS template: no static value (it is just typed), and every contact field with an optional fallback. */
  template?: boolean;
  /** A transactional template's parameters: their own Type, listing 'param:+' (a new one) then 'param:key' for each. */
  paramOptions?: Option[];
  /** The chosen one of those, or ''. */
  paramSelected?: string;
  onParamPick?: (value: string) => void;
}

export function VariableMappingCard({ placeholder, mapping, onChange, language, customFields, loadingFields, tags, smart, template = false, paramOptions, paramSelected = '', onParamPick }: Props) {
  const t = useTranslations('Broadcasts.wizard.personalize');
  const locale = useLocale();

  // A mapping saved with one of these keeps its choices even if the workspace no longer offers them.
  const extended = smart || ['datetime', 'business', 'rotate'].includes(mapping.type);

  // Full contact fields and fallbacks.
  const full = smart || template;

  const types: Option[] = [
    ...(paramOptions ? [{ value: 'param', label: t('typeParameter') }] : []),
    ...(template ? [] : [{ value: 'static', label: t('typeStatic') }]),
    { value: 'field', label: t('typeContact') },
    { value: 'custom_field', label: t('typeCustom') },
    ...(extended
      ? [
          { value: 'datetime', label: t('typeDateTime') },
          { value: 'business', label: t('typeBusiness') },
          { value: 'rotate', label: t('typeRotate') },
        ]
      : []),
  ];

  const fallbackFor = (value: string) => (NAME_FIELDS.includes(value) ? nameFallback(language) : '');

  function pickValue(value: string) {
    switch (mapping.type) {
      case 'field':
        return onChange(full ? { type: 'field', value, fallback: fallbackFor(value) } : { type: 'field', value });
      case 'custom_field': {
        const format = isDateField(customFields.find((f) => f.id === value)) ? 'date' : undefined;
        return onChange(full ? { type: 'custom_field', value, format, fallback: '' } : { type: 'custom_field', value });
      }
      case 'datetime':
        return onChange({ type: 'datetime', value: value as DateTimeKey, ...(value === 'date_in' ? { days: 7 } : {}) });
      case 'business':
        return onChange(value === 'teammate' ? { type: 'business', value: 'teammate', fallback: '' } : { type: 'business', value: 'name' });
      case 'rotate': {
        const mode = value as RotateMode;
        return onChange({ type: 'rotate', value: mode, options: Array(mode === 'weekday' ? 7 : 2).fill('') });
      }
    }
  }

  const valueOptions: Option[] =
    mapping.type === 'field'
      ? (full || 'fallback' in mapping ? SMART_FIELDS : BASIC_FIELDS).map((f) => ({ value: f, label: t(`fieldMap.${f}`) }))
      : mapping.type === 'custom_field'
        ? customFields.map((f) => ({ value: f.id, label: f.field_name }))
        : mapping.type === 'datetime'
          ? DATE_TIME_KEYS.map((k) => ({ value: k, label: t(`dateTime.${k}`) }))
          : mapping.type === 'business'
            ? [
                { value: 'name', label: t('business.name') },
                { value: 'teammate', label: t('business.teammate') },
              ]
            : mapping.type === 'rotate'
              ? ROTATE_MODES.map((m) => ({ value: m, label: t(`rotate.${m}`) }))
              : [];

  const valuePlaceholder =
    mapping.type === 'field'
      ? t('selectContactField')
      : mapping.type === 'custom_field'
        ? loadingFields
          ? t('loadingFields')
          : customFields.length === 0
            ? t('noCustomFields')
            : t('selectCustomField')
        : t('selectValue');

  const fallback =
    (mapping.type === 'field' || mapping.type === 'custom_field' || (mapping.type === 'business' && mapping.value === 'teammate')) &&
    mapping.value &&
    !paramSelected &&
    (full || mapping.fallback !== undefined) ? (
      <Field label={t('fallback')}>
        <Input
          value={mapping.fallback ?? ''}
          onChange={(e) => onChange({ ...mapping, fallback: e.target.value })}
          placeholder={t('fallbackHint')}
          className={inputClass}
        />
      </Field>
    ) : null;

  const options = mapping.type === 'rotate' ? (mapping.options ?? []) : [];
  const setOption = (index: number, value: string) => {
    if (mapping.type === 'rotate') onChange({ ...mapping, options: options.map((o, i) => (i === index ? value : o)) });
  };
  // 4 January 1970 was a Sunday.
  const weekdayName = (i: number) => new Intl.DateTimeFormat(locale, { weekday: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(1970, 0, 4 + i)));

  return (
    <div className="rounded-xl border border-border bg-card/50 p-4">
      {placeholder ? (
        <div className="mb-3">
          <span className="inline-flex items-center rounded-md bg-primary/10 px-2 py-0.5 text-xs font-mono font-medium text-primary">{placeholder}</span>
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label={t('type')}>
          <Picker
            value={paramSelected ? 'param' : mapping.type}
            options={types}
            onChange={(type) => {
              if (type === 'param') return onParamPick?.(paramOptions?.[1]?.value ?? 'param:+');
              onParamPick?.('');
              onChange({ type: type as VariableMapping['type'], value: '' });
            }}
          />
        </Field>

        <Field label={paramSelected ? t('typeParameter') : mapping.type === 'static' ? t('staticValue') : mapping.type === 'field' ? t('contactField') : mapping.type === 'custom_field' ? t('customField') : t('value')}>
          {mapping.type === 'static' && !paramSelected ? (
            <Input value={mapping.value} onChange={(e) => onChange({ type: 'static', value: e.target.value })} placeholder={t('enterValue')} className={inputClass} />
          ) : (
            <Picker
              value={paramSelected || mapping.value}
              options={paramSelected && paramOptions ? paramOptions : valueOptions}
              placeholder={valuePlaceholder}
              onChange={(v) => {
                if (v.startsWith('param:')) return onParamPick?.(v);
                onParamPick?.('');
                pickValue(v);
              }}
            />
          )}
        </Field>

        {mapping.type === 'custom_field' && (full || mapping.format) && isDateField(customFields.find((f) => f.id === mapping.value)) && (
          <Field label={t('showAs')}>
            <Picker
              value={mapping.format ?? 'stored'}
              options={(['date', 'days_until', 'years_since', 'stored'] as const).map((f) => ({ value: f, label: t(`format.${f}`) }))}
              onChange={(f) => onChange({ ...mapping, format: f === 'stored' ? undefined : (f as DateFormat) })}
            />
          </Field>
        )}

        {mapping.type === 'datetime' && mapping.value === 'date_in' && (
          <Field label={t('daysAhead')}>
            <Input
              type="number"
              min={0}
              max={365}
              value={mapping.days ?? 0}
              onChange={(e) => onChange({ ...mapping, days: Math.min(365, Math.max(0, Math.round(Number(e.target.value) || 0))) })}
              className={inputClass}
            />
          </Field>
        )}

        {mapping.type === 'datetime' && mapping.value === 'days_until' && (
          <Field label={t('targetDate')}>
            <Input type="date" value={mapping.date ?? ''} onChange={(e) => onChange({ ...mapping, date: e.target.value })} className={inputClass} />
          </Field>
        )}

        {fallback}

        {mapping.type === 'rotate' && mapping.value === 'tag' && (
          <Field label={t('tag')}>
            <Picker
              value={mapping.tagId ?? ''}
              options={tags.map((tag) => ({ value: tag.id, label: tag.name }))}
              placeholder={t('selectTag')}
              onChange={(tagId) => onChange({ ...mapping, tagId })}
            />
          </Field>
        )}
      </div>

      {mapping.type === 'rotate' && mapping.value && (
        <div className="mt-3 space-y-2">
          {options.map((option, i) => {
            const label = mapping.value === 'weekday' ? weekdayName(i) : mapping.value === 'tag' ? t(i === 0 ? 'withTag' : 'withoutTag') : t('wording', { number: i + 1 });
            return (
              <div key={i} className="flex items-center gap-2">
                <span className="w-24 shrink-0 text-xs text-muted-foreground">{label}</span>
                <Input value={option} onChange={(e) => setOption(i, e.target.value)} aria-label={label} className={inputClass} />
                {mapping.value === 'turns' && options.length > 2 && (
                  <Button type="button" variant="ghost" size="icon" aria-label={t('removeWording')} onClick={() => onChange({ ...mapping, options: options.filter((_, j) => j !== i) })}>
                    <X className="h-4 w-4" />
                  </Button>
                )}
              </div>
            );
          })}
          {mapping.value === 'turns' && options.length < MAX_WORDINGS && (
            <Button type="button" variant="ghost" size="sm" onClick={() => onChange({ ...mapping, options: [...options, ''] })}>
              <Plus className="h-4 w-4" />
              {t('addWording')}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
