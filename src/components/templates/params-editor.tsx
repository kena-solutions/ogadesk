'use client';

import { useTranslations } from 'next-intl';
import { Plus, Trash2 } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { MAX_PARAMS, PARAM_KEY, paramTag, type TemplateParam } from '@/lib/templates/params';

/** The values a transactional template takes from the API call. Each is used in the text as {{param.key}}. */
export function ParamsEditor({ params, onChange, onInsert, disabled }: { params: TemplateParam[]; onChange: (next: TemplateParam[]) => void; onInsert?: (tag: string) => void; disabled?: boolean }) {
  const t = useTranslations('TemplatesHub');
  const set = (i: number, patch: Partial<TemplateParam>) => onChange(params.map((p, n) => (n === i ? { ...p, ...patch } : p)));
  const clean = (v: string) => v.toLowerCase().replace(/[^a-z0-9_]/g, '_').slice(0, 32);
  const taken = (key: string, i: number) => params.some((p, n) => n !== i && p.key === key);
  return (
    <div className="space-y-2 rounded-lg border p-3 text-sm">
      <div>
        <p className="font-medium">{t('paramsTitle')}</p>
        <p className="text-muted-foreground text-xs">{t('paramsHint')}</p>
      </div>
      {params.map((p, i) => {
        const bad = p.key !== '' && (!PARAM_KEY.test(p.key) || taken(p.key, i));
        return (
          <div key={i} className="flex flex-wrap items-center gap-2">
            <Input aria-label={t('paramName')} aria-invalid={bad} value={p.key} placeholder={t('paramNamePlaceholder')} maxLength={32} disabled={disabled} onChange={(e) => set(i, { key: clean(e.target.value) })} className="w-40 font-mono text-xs" />
            <Input aria-label={t('paramExample')} value={p.sample} placeholder={t('paramExamplePlaceholder')} maxLength={80} disabled={disabled} onChange={(e) => set(i, { sample: e.target.value })} className="min-w-0 flex-1 text-xs" />
            {onInsert && p.key && !bad ? (
              <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={() => onInsert(paramTag(p.key))}>{t('paramInsert')}</Button>
            ) : null}
            <Button type="button" variant="ghost" size="icon" aria-label={t('paramRemove')} disabled={disabled} onClick={() => onChange(params.filter((_, n) => n !== i))}>
              <Trash2 className="size-4" />
            </Button>
          </div>
        );
      })}
      <Button type="button" variant="outline" size="sm" disabled={disabled || params.length >= MAX_PARAMS} onClick={() => onChange([...params, { key: '', sample: '' }])}>
        <Plus className="size-4" /> {t('paramAdd')}
      </Button>
    </div>
  );
}
