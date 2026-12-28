'use client';

import { useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Braces } from 'lucide-react';

import { VariableMappingCard } from '@/components/broadcasts/variable-mapping-card';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useAuth } from '@/hooks/use-auth';
import { useFeatureGate } from '@/hooks/use-feature-gate';
import { isComplete, type VariableMapping } from '@/lib/broadcasts/params';
import { createClient } from '@/lib/supabase/client';
import { mappingToTag, sampleValue } from '@/lib/templates/variable-tags';
import type { CustomField, Tag } from '@/types';

const START: VariableMapping = { type: 'field', value: '' };

/** An empty "If empty, write" is allowed in a template, unlike in a WhatsApp message. */
function withoutEmptyFallback(m: VariableMapping): VariableMapping {
  if (!('fallback' in m) || m.fallback?.trim()) return m;
  const rest = { ...m };
  delete rest.fallback;
  return rest;
}

/**
 * "Personalize": choose a contact detail, custom field, date, business or rotating value, with the same card the
 * WhatsApp broadcast wizard uses, and it is handed back as a {{tag}} to put in an email or SMS.
 */
export function VariablePicker({ onPick, disabled, title }: { onPick: (tag: string) => void; disabled?: boolean; title?: string }) {
  const t = useTranslations('EmailEditor');
  const locale = useLocale();
  const { account, accountTimezone } = useAuth();
  const smart = useFeatureGate()('action.templateSmartValues');
  const [open, setOpen] = useState(false);
  const [mapping, setMapping] = useState<VariableMapping>(START);
  const [fields, setFields] = useState<CustomField[] | null>(null);
  const [tags, setTags] = useState<Tag[]>([]);

  function show() {
    setMapping(START);
    setOpen(true);
    const db = createClient();
    void Promise.all([db.from('custom_fields').select('*').order('field_name'), db.from('tags').select('*').order('name')]).then(([f, g]) => {
      setFields((f.data ?? []) as CustomField[]);
      setTags((g.data ?? []) as Tag[]);
    });
  }

  const chosen = withoutEmptyFallback(mapping);
  const tag = isComplete(chosen) ? mappingToTag(chosen, { customFields: fields ?? [], tags }) : '';
  const example = !tag
    ? ''
    : sampleValue(chosen.type === 'custom_field' ? { ...chosen, value: fields?.find((f) => f.id === chosen.value)?.field_name ?? '' } : chosen, {
        businessName: account?.name,
        timeZone: accountTimezone,
        language: locale,
      });

  return (
    <>
      <Button type="button" variant="outline" size="sm" disabled={disabled} title={title} onClick={show}>
        <Braces className="size-4" /> {t('personalize')}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>{t('personalize')}</DialogTitle>
            <DialogDescription>{t('personalizeHint')}</DialogDescription>
          </DialogHeader>
          <VariableMappingCard
            placeholder=""
            template
            smart={smart}
            mapping={mapping}
            onChange={setMapping}
            language={locale}
            customFields={fields ?? []}
            loadingFields={fields === null}
            tags={tags}
          />
          {tag ? (
            <div className="bg-muted space-y-1 rounded-lg p-3 text-sm">
              <p><span className="text-muted-foreground">{t('personalizeExample')}</span> {example}</p>
              <p className="text-muted-foreground font-mono text-xs break-all">{tag}</p>
            </div>
          ) : null}
          <div className="flex justify-end">
            <Button
              type="button"
              disabled={!tag}
              onClick={() => {
                setOpen(false);
                onPick(tag);
              }}
            >
              {t('personalizeInsert')}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
