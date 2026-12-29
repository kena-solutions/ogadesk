'use client';

// Welcome message variables: one row per variable of the chosen template, each mapped to a form field (or typed text).
// Stored as the template's params in order, e.g. ["{{name}}", "{{company}}"]; the server fills them from the answers.

import { Fragment, type ReactNode } from 'react';
import { Check } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { Input } from '@/components/ui/input';
import type { FormField } from '@/lib/forms/types';
import type { FieldDef } from '@/lib/custom-fields/types';
import { cn } from '@/lib/utils';
import { selectCls } from './settings-row';

const TEXT = '__text__';
const BUILT_IN = ['name', 'phone', 'email', 'company', 'message'] as const;

export interface ParamChoice {
  token: string;
  label: string;
}

/** The form fields a template variable can take its value from. */
export function paramChoices(fields: FormField[], customFields: FieldDef[], fallback: (k: string) => string): ParamChoice[] {
  const out: ParamChoice[] = [];
  for (const f of fields) {
    if ((BUILT_IN as readonly string[]).includes(f.kind)) out.push({ token: `{{${f.kind}}}`, label: f.label || fallback(f.kind) });
    else if (f.kind === 'custom_field') {
      const def = customFields.find((c) => c.id === f.customFieldId);
      if (def) out.push({ token: `{{${def.key}}}`, label: f.label || def.field_name });
    } else if (f.kind === 'hidden' && f.param) out.push({ token: `{{${f.param}}}`, label: f.label || f.param });
  }
  return out.filter((c, i) => out.findIndex((x) => x.token === c.token) === i);
}

/** The message as the lead will read it, each variable shown as the field (or text) that fills it. */
export function TemplatePreview({
  template,
  params,
  choices,
  badge,
  renderTag,
}: {
  template: { header?: string; body: string; footer?: string; variables: string[] };
  params: string[];
  choices: ParamChoice[];
  /** What the pill says; "Approved" when not given (WhatsApp). */
  badge?: string;
  /** Shows the tags that are not one of `variables` (contact details, dates...); left as written when not given. */
  renderTag?: (inner: string) => ReactNode;
}) {
  const t = useTranslations('Forms.settings');
  const show = (text: string) =>
    text.split(/(\{\{[^{}<>]{1,1500}\}\})/g).map((part, i) => {
      const inner = /^\{\{([^{}<>]+)\}\}$/.exec(part)?.[1];
      if (!inner) return part;
      const at = template.variables.indexOf(inner);
      if (at < 0) return renderTag ? <Fragment key={i}>{renderTag(inner) ?? part}</Fragment> : part;
      const value = (params[at] ?? '').trim();
      const field = choices.find((c) => c.token === value);
      if (value && !field) return <span key={i} className="font-medium">{value}</span>;
      return (
        <span key={i} className={cn('rounded px-1 font-medium', field ? 'bg-primary/10 text-primary' : 'bg-amber-500/15 text-amber-600')}>
          {field ? `{{${field.label}}}` : part}
        </span>
      );
    });
  return (
    <div className="mt-2 space-y-1.5 rounded-lg border border-border bg-muted/40 p-2.5">
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-xs text-emerald-600 dark:text-emerald-400">
        <Check className="size-3" aria-hidden />
        {badge ?? t('welcomeApproved')}
      </span>
      {template.header ? <p className="text-sm font-medium">{show(template.header)}</p> : null}
      <p className="whitespace-pre-wrap break-words text-sm">{show(template.body)}</p>
      {template.footer ? <p className="text-xs text-muted-foreground">{template.footer}</p> : null}
    </div>
  );
}

export function WelcomeParams({
  variables,
  params,
  choices,
  disabled,
  onChange,
  labels,
  optional,
}: {
  /** What each row is called; the tag itself when not given. */
  labels?: string[];
  /** Nothing has to be picked: what the empty choice says, and the line above the rows. */
  optional?: { empty: string; hint: string };
  /** The template's variable keys, in send order ("1", "2" or named). */
  variables: string[];
  params: string[];
  choices: ParamChoice[];
  disabled: boolean;
  onChange: (params: string[]) => void;
}) {
  const t = useTranslations('Forms.settings');
  if (variables.length === 0) return null;
  const set = (i: number, v: string) => {
    const next = variables.map((_, k) => params[k] ?? '');
    next[i] = v;
    onChange(next);
  };
  const missing = !optional && variables.some((_, i) => !(params[i] ?? '').trim());

  return (
    <div className="mt-2 space-y-2 rounded-lg border border-border p-2">
      <p className="text-xs text-muted-foreground">{optional?.hint ?? t('welcomeMapHint')}</p>
      {variables.map((key, i) => {
        const cur = params[i] ?? '';
        const known = choices.some((c) => c.token === cur);
        const text = !known && cur !== '';
        return (
          <div key={key} className="space-y-1">
            <span className={cn('block break-all text-xs text-muted-foreground', !labels && 'font-mono')}>{labels?.[i] ?? `{{${key}}}`}</span>
            <div className="space-y-1">
              <select
                className={selectCls}
                aria-label={labels?.[i] ?? key}
                disabled={disabled}
                value={known ? cur : text ? TEXT : ''}
                onChange={(e) => set(i, e.target.value === TEXT ? ' ' : e.target.value)}
              >
                <option value="">{optional?.empty ?? t('welcomeMapPick')}</option>
                {choices.map((c) => (
                  <option key={c.token} value={c.token}>
                    {c.label}
                  </option>
                ))}
                <option value={TEXT}>{t('welcomeMapText')}</option>
              </select>
              {text || cur === ' ' ? <Input disabled={disabled} value={cur.trim() === '' ? '' : cur} placeholder={t('welcomeMapTextPlaceholder')} maxLength={200} onChange={(e) => set(i, e.target.value || ' ')} /> : null}
            </div>
          </div>
        );
      })}
      {missing ? <p className="text-xs text-destructive">{t('welcomeMapMissing')}</p> : null}
    </div>
  );
}
