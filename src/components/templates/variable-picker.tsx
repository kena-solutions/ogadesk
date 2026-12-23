'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Braces } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { TEMPLATE_VARIABLES, variableTag, type TemplateVariable } from '@/lib/templates/variables';

const LABEL: Record<TemplateVariable, 'varName' | 'varFirstName' | 'varEmail' | 'varPhone'> = { name: 'varName', first_name: 'varFirstName', email: 'varEmail', phone: 'varPhone' };

/** The {} button: pick a contact detail, optionally say what to write when it is empty, and it is inserted as a tag. */
export function VariablePicker({ onPick, disabled }: { onPick: (tag: string) => void; disabled?: boolean }) {
  const t = useTranslations('EmailEditor');
  const [open, setOpen] = useState(false);
  const [fallback, setFallback] = useState('');
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger disabled={disabled} aria-label={t('variables')} className="hover:bg-muted inline-flex size-8 items-center justify-center rounded-lg border outline-none disabled:opacity-50">
        <Braces className="size-4" />
      </PopoverTrigger>
      <PopoverContent align="end">
        <p className="text-xs font-medium">{t('variablesTitle')}</p>
        <label className="space-y-1 text-xs">
          {t('fallbackLabel')}
          <Input value={fallback} maxLength={40} placeholder={t('fallbackPlaceholder')} onChange={(e) => setFallback(e.target.value)} />
        </label>
        <div className="flex flex-wrap gap-1.5">
          {TEMPLATE_VARIABLES.map((v) => (
            <Button
              key={v}
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                onPick(variableTag(v, fallback));
                setOpen(false);
                setFallback('');
              }}
            >
              {t(LABEL[v])}
            </Button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}
