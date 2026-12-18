'use client';

// Welcome message variables: one row per variable of the chosen template, each mapped to a form field (or typed text).
// Stored as the template's params in order, e.g. ["{{name}}", "{{company}}"]; the server fills them from the answers.

import { useTranslations } from 'next-intl';

import { Input } from '@/components/ui/input';
import type { FormField } from '@/lib/forms/types';
import type { FieldDef } from '@/lib/custom-fields/types';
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

export function WelcomeParams({
  variables,
  params,
  choices,
  disabled,
  onChange,
}: {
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
  const missing = variables.some((_, i) => !(params[i] ?? '').trim());

  return (
    <div className="mt-2 space-y-2 rounded-lg border border-border p-2">
      <p className="text-xs text-muted-foreground">{t('welcomeMapHint')}</p>
      {variables.map((key, i) => {
        const cur = params[i] ?? '';
        const known = choices.some((c) => c.token === cur);
        const text = !known && cur !== '';
        return (
          <div key={key} className="grid grid-cols-[4rem_1fr] items-center gap-2">
            <span className="truncate font-mono text-xs text-muted-foreground">{`{{${key}}}`}</span>
            <div className="space-y-1">
              <select
                className={selectCls}
                disabled={disabled}
                value={known ? cur : text ? TEXT : ''}
                onChange={(e) => set(i, e.target.value === TEXT ? ' ' : e.target.value)}
              >
                <option value="">{t('welcomeMapPick')}</option>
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
