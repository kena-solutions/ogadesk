'use client';

import { useTranslations } from 'next-intl';

import { TEMPLATE_CATEGORIES, type TemplateCategory } from '@/lib/templates/categories';
import { cn } from '@/lib/utils';

/** Transactional or Marketing, as two buttons with a one-line hint. Email and SMS templates have one. */
export function CategoryPicker({ value, onChange, disabled }: { value: TemplateCategory; onChange: (v: TemplateCategory) => void; disabled?: boolean }) {
  const t = useTranslations('TemplatesHub');
  return (
    <div className="space-y-1.5 text-sm">
      <span className="font-medium">{t('catLabel')}</span>
      <div role="radiogroup" aria-label={t('catLabel')} className="grid grid-cols-2 gap-2">
        {TEMPLATE_CATEGORIES.map((c) => (
          <button
            key={c}
            type="button"
            role="radio"
            aria-checked={value === c}
            disabled={disabled}
            onClick={() => onChange(c)}
            className={cn('rounded-lg border px-3 py-2 text-left transition-colors disabled:opacity-60', value === c ? 'border-primary bg-primary/5' : 'hover:bg-muted/60')}
          >
            <span className="block font-medium">{t(c === 'transactional' ? 'catTransactional' : 'catMarketing')}</span>
            <span className="text-muted-foreground block text-xs">{t(c === 'transactional' ? 'catTransactionalHint' : 'catMarketingHint')}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
