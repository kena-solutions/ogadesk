'use client';

import { useEffect, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Braces, Pencil, Trash2 } from 'lucide-react';

import { VariableMappingCard } from '@/components/broadcasts/variable-mapping-card';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { useAuth } from '@/hooks/use-auth';
import { useFeatureGate } from '@/hooks/use-feature-gate';
import { isComplete, type VariableMapping } from '@/lib/broadcasts/params';
import { createClient } from '@/lib/supabase/client';
import { mappingLabel, sampleFor, type VariableDefaults } from '@/lib/whatsapp/template-variables';
import type { TagRefs } from '@/lib/templates/variable-tags';
import type { CustomField, Tag } from '@/types';

const START: VariableMapping = { type: 'field', value: '' };
/** A Utility template is sent by the owner's system, which passes values in: those are a Parameter. */
const PARAMETER: VariableMapping = { type: 'static', value: '' };

/** The workspace's custom fields and tags, loaded once while a template is being written. */
export function useVariableRefs(active: boolean): { refs: TagRefs; fields: CustomField[] | null; tags: Tag[] } {
  const [fields, setFields] = useState<CustomField[] | null>(null);
  const [tags, setTags] = useState<Tag[]>([]);
  useEffect(() => {
    if (!active || fields) return;
    let cancelled = false;
    const db = createClient();
    void Promise.all([db.from('custom_fields').select('*').order('field_name'), db.from('tags').select('*').order('name')]).then(([f, g]) => {
      if (cancelled) return;
      setFields((f.data ?? []) as CustomField[]);
      setTags((g.data ?? []) as Tag[]);
    });
    return () => void (cancelled = true);
  }, [active, fields]);
  return { refs: { customFields: fields ?? [], tags }, fields, tags };
}

/** Choose what one {{n}} stands for, with the same card the broadcast step uses. Gives back the choice and an example for Meta. */
export function WhatsAppVariableDialog({ open, onOpenChange, initial, utility, fields, tags, title, saveLabel, onSave }: {
  open: boolean;
  /** A Utility template: new variables start as a Parameter. */
  utility?: boolean;
  onOpenChange: (open: boolean) => void;
  initial?: VariableMapping;
  fields: CustomField[] | null;
  tags: Tag[];
  title: string;
  saveLabel: string;
  onSave: (mapping: VariableMapping, sample: string) => void;
}) {
  const t = useTranslations('Settings.templates');
  const locale = useLocale();
  const { account, accountTimezone } = useAuth();
  const smart = useFeatureGate()('action.smartVariables');
  const [mapping, setMapping] = useState<VariableMapping>(START);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (open) setMapping(initial ?? (utility ? PARAMETER : START));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const refs = { customFields: fields ?? [], tags };
  const example = isComplete(mapping) ? sampleFor(mapping, refs, { businessName: account?.name, timeZone: accountTimezone, language: locale }) : '';

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{t('variableHint')}</DialogDescription>
        </DialogHeader>
        <VariableMappingCard
          placeholder=""
          mapping={mapping}
          onChange={setMapping}
          language={locale}
          customFields={fields ?? []}
          loadingFields={fields === null}
          tags={tags}
          smart={smart}
        />
        <div className="flex justify-end">
          <Button type="button" disabled={!isComplete(mapping)} onClick={() => { onOpenChange(false); onSave(mapping, example); }}>
            {saveLabel}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** "Personalize": opens the dialog and hands back the choice to put in the body at the cursor. */
export function WhatsAppPersonalize({ disabled, utility, fields, tags, onPick }: { disabled?: boolean; utility?: boolean; fields: CustomField[] | null; tags: Tag[]; onPick: (mapping: VariableMapping, sample: string) => void }) {
  const t = useTranslations('Settings.templates');
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={() => setOpen(true)}>
        <Braces className="size-4" /> {t('personalize')}
      </Button>
      <WhatsAppVariableDialog open={open} onOpenChange={setOpen} utility={utility} fields={fields} tags={tags} title={t('personalize')} saveLabel={t('personalizeInsert')} onSave={onPick} />
    </>
  );
}

/** One row per {{n}} in the body: what it stands for, the example Meta needs, and Edit / Remove. */
export function VariablesList({ blanks, defaults, samples, refs, fields, tags, disabled, onSample, onChoose, onRemove }: {
  blanks: string[];
  defaults: VariableDefaults;
  samples: string[];
  refs: TagRefs;
  fields: CustomField[] | null;
  tags: Tag[];
  disabled?: boolean;
  onSample: (index: number, value: string) => void;
  onChoose: (key: string, mapping: VariableMapping, sample: string) => void;
  onRemove: (key: string) => void;
}) {
  const t = useTranslations('Settings.templates');
  const [editing, setEditing] = useState<string | null>(null);
  if (blanks.length === 0) return null;
  return (
    <div className="space-y-1.5 pt-1">
      <p className="text-muted-foreground text-[11px] font-medium">{t('variablesTitle')}</p>
      {blanks.map((key, i) => {
        const label = mappingLabel(defaults[key], refs);
        return (
          <div key={key} className="flex items-center gap-2">
            <div className="w-40 shrink-0 truncate text-sm">
              <span className="text-muted-foreground font-mono text-xs">{`{{${key}}}`}</span>{' '}
              {label ? <span className="font-medium">{label}</span> : <span className="text-muted-foreground italic">{t('variableNotSet')}</span>}
            </div>
            <Input
              id={`template-body-sample-${i}`}
              aria-label={t('sampleAria', { var: `{{${key}}}` })}
              placeholder={t('samplePlaceholder', { var: `{{${key}}}` })}
              value={samples[i] ?? ''}
              onChange={(e) => onSample(i, e.target.value)}
              disabled={disabled}
              className="bg-muted border-border text-foreground placeholder:text-muted-foreground"
            />
            <Button type="button" variant="ghost" size="icon" aria-label={t('variableEdit')} disabled={disabled} onClick={() => setEditing(key)}>
              <Pencil className="size-4" />
            </Button>
            <Button type="button" variant="ghost" size="icon" aria-label={t('variableRemove')} disabled={disabled} onClick={() => onRemove(key)}>
              <Trash2 className="size-4" />
            </Button>
          </div>
        );
      })}
      <WhatsAppVariableDialog
        open={editing !== null}
        onOpenChange={(o) => !o && setEditing(null)}
        initial={editing ? defaults[editing] : undefined}
        fields={fields}
        tags={tags}
        title={t('variableEditTitle', { var: editing ? `{{${editing}}}` : '' })}
        saveLabel={t('variableSave')}
        onSave={(m, s) => editing && onChoose(editing, m, s)}
      />
    </div>
  );
}
