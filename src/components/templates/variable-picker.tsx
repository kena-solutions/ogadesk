'use client';

import { useEffect, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Braces } from 'lucide-react';

import { VariableMappingCard } from '@/components/broadcasts/variable-mapping-card';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { Textarea } from '@/components/ui/textarea';
import { useAuth } from '@/hooks/use-auth';
import { useFeatureGate } from '@/hooks/use-feature-gate';
import { isComplete, type VariableMapping } from '@/lib/broadcasts/params';
import { createClient } from '@/lib/supabase/client';
import { useTemplateParams } from '@/components/templates/params-context';
import { PARAM_KEY, paramTag, parseParamTag } from '@/lib/templates/params';
import { bindTag, mappingToTag, parseTag, sampleValue, usesContact } from '@/lib/templates/variable-tags';
import { Input } from '@/components/ui/input';
import type { CustomField, Tag } from '@/types';

const START: VariableMapping = { type: 'field', value: '' };

/** An empty "If empty, write" is allowed in a template, unlike in a WhatsApp message. */
function withoutEmptyFallback(m: VariableMapping): VariableMapping {
  if (!('fallback' in m) || m.fallback?.trim()) return m;
  const rest = { ...m };
  delete rest.fallback;
  return rest;
}

/** One whole {{tag}}: what the Advanced tab accepts. */
const WHOLE_TAG = /^\{\{\s*([^{}<>]{1,1500}?)\s*\}\}$/

/**
 * Choose a contact detail, custom field, date, business or rotating value with the same card the WhatsApp broadcast
 * wizard uses, and get it back as a {{tag}}. With `initialTag` it edits that tag, and an Advanced tab lets you write
 * the syntax yourself.
 */
export function VariableDialog({ open, onOpenChange, initialTag, title, description, saveLabel, onSave }: { open: boolean; onOpenChange: (open: boolean) => void; initialTag?: string; title: string; description?: string; saveLabel: string; onSave: (tag: string) => void }) {
  const t = useTranslations('EmailEditor');
  const locale = useLocale();
  const { account, accountTimezone } = useAuth();
  const smart = useFeatureGate()('action.templateSmartValues');
  const [mapping, setMapping] = useState<VariableMapping>(START);
  const [fields, setFields] = useState<CustomField[] | null>(null);
  const [tags, setTags] = useState<Tag[]>([]);
  const [tab, setTab] = useState<'basic' | 'advanced'>('basic');
  // A transactional template's own parameters, listed first in the contact field list.
  const { on: paramsOn, params, setSample } = useTemplateParams();
  const [paramSel, setParamSel] = useState('');
  const [newKey, setNewKey] = useState('');
  const [sample, setSampleText] = useState('');
  const [paramFallback, setParamFallback] = useState('');
  const [syntax, setSyntax] = useState('');
  const editing = initialTag !== undefined;

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const db = createClient();
    void Promise.all([db.from('custom_fields').select('*').order('field_name'), db.from('tags').select('*').order('name')]).then(([f, g]) => {
      if (cancelled) return;
      const loadedFields = (f.data ?? []) as CustomField[];
      const loadedTags = (g.data ?? []) as Tag[];
      setFields(loadedFields);
      setTags(loadedTags);
      // An edited tag opens as the choices that wrote it, when it is one of ours.
      const parsed = initialTag ? parseTag(initialTag.replace(/^\{\{|\}\}$/g, '')) : null;
      if (parsed) setMapping(bindTag(parsed, { customFields: loadedFields, tags: loadedTags }));
    });
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setMapping(START);
    setSyntax(initialTag ? `{{ ${initialTag.replace(/^\{\{\s*|\s*\}\}$/g, '')} }}` : '');
    const asParam = initialTag ? parseParamTag(initialTag) : null;
    const inner = initialTag ? initialTag.replace(/^\{\{\s*|\s*\}\}$/g, '').trim() : '';
    // A bare name nothing understands ({{otp_code}}, as an AI once wrote): offered as that parameter, one Save fixes it.
    const bare = paramsOn && initialTag && !asParam && !parseTag(inner) && PARAM_KEY.test(inner) ? inner : '';
    const known = bare && params.some((p) => p.key === bare);
    // Adding to a template that takes parameters starts on Parameter: the first one it has, else a new one.
    setParamSel(asParam ? `param:${asParam.key}` : bare ? (known ? `param:${bare}` : 'param:+') : paramsOn && !initialTag ? (params[0] ? `param:${params[0].key}` : 'param:+') : '');
    setNewKey(bare && !known ? bare : '');
    setSampleText(asParam ? (params.find((p) => p.key === asParam.key)?.sample ?? '') : '');
    setParamFallback(asParam?.fallback ?? '');
    setTab(!asParam && !bare && initialTag && !parseTag(initialTag.replace(/^\{\{|\}\}$/g, '')) ? 'advanced' : 'basic');
    return () => void (cancelled = true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialTag]);

  const chosen = withoutEmptyFallback(mapping);
  const basicTag = isComplete(chosen) ? mappingToTag(chosen, { customFields: fields ?? [], tags }) : '';
  const written = syntax.match(WHOLE_TAG);
  const advancedTag = written ? `{{${written[1]}}}` : '';
  const paramKey = paramSel === 'param:+' ? newKey : paramSel.replace(/^param:/, '');
  const paramValid = PARAM_KEY.test(paramKey);
  const paramTagText = paramSel && paramValid ? paramTag(paramKey, paramFallback) : '';
  const tag = tab === 'advanced' ? advancedTag : paramSel ? paramTagText : basicTag;
  const paramOptions = paramsOn ? [{ value: 'param:+', label: t('paramNew') }, ...params.map((p) => ({ value: `param:${p.key}`, label: t('paramOption', { key: p.key }) }))] : undefined;
  const example = !basicTag
    ? ''
    : sampleValue(chosen.type === 'custom_field' ? { ...chosen, value: fields?.find((f) => f.id === chosen.value)?.field_name ?? '' } : chosen, {
        businessName: account?.name,
        timeZone: accountTimezone,
        language: locale,
      });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description ? <DialogDescription>{description}</DialogDescription> : null}
        </DialogHeader>
        {editing ? <SegmentedControl value={tab} onChange={setTab} options={[{ value: 'basic', label: t('basicSettings') }, { value: 'advanced', label: t('advancedSettings') }]} /> : null}
        {tab === 'basic' ? (
          <>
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
              paramOptions={paramOptions}
              paramSelected={paramSel}
              onParamPick={setParamSel}
            />
            {paramSel ? (
              <div className="space-y-3 text-sm">
                {paramSel === 'param:+' ? (
                  <label className="block space-y-1 font-medium">
                    {t('paramName')}
                    <Input value={newKey} maxLength={32} placeholder={t('paramNamePlaceholder')} className="font-mono text-xs" onChange={(e) => setNewKey(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '_'))} />
                    {newKey && !paramValid ? <span className="text-destructive block text-xs font-normal">{t('paramNameInvalid')}</span> : <span className="text-muted-foreground block text-xs font-normal">{t('paramNameHint')}</span>}
                  </label>
                ) : null}
                <label className="block space-y-1 font-medium">
                  {t('paramExample')}
                  <Input value={sample} maxLength={80} placeholder={t('paramExamplePlaceholder')} onChange={(e) => setSampleText(e.target.value)} />
                  <span className="text-muted-foreground block text-xs font-normal">{t('paramExampleHint')}</span>
                </label>
                <label className="block space-y-1 font-medium">
                  {t('paramFallback')}
                  <Input value={paramFallback} maxLength={40} onChange={(e) => setParamFallback(e.target.value.replace(/["{}|\\<>\r\n]/g, ''))} />
                </label>
                {paramTagText ? <p className="bg-muted text-muted-foreground rounded-lg p-3 font-mono text-xs break-all">{paramTagText}</p> : null}
              </div>
            ) : null}
            {!paramSel && basicTag && paramsOn && usesContact('email', basicTag) && usesContact('sms', basicTag) ? (
              <p className="rounded-lg bg-amber-50 p-3 text-xs text-amber-900">{t('contactIdHint')}</p>
            ) : null}
            {!paramSel && basicTag ? (
              <div className="bg-muted space-y-1 rounded-lg p-3 text-sm">
                <p><span className="text-muted-foreground">{t('personalizeExample')}</span> {example}</p>
                <p className="text-muted-foreground font-mono text-xs break-all">{basicTag}</p>
              </div>
            ) : null}
          </>
        ) : tab === 'advanced' ? (
          <div className="space-y-2">
            <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{t('editSyntaxWarning')}</p>
            <label className="space-y-1 text-sm font-medium">
              {t('variableSyntax')}
              <Textarea value={syntax} rows={4} maxLength={1600} spellCheck={false} className="font-mono text-xs" onChange={(e) => setSyntax(e.target.value)} />
            </label>
            {syntax.trim() && !advancedTag ? <p className="text-destructive text-xs">{t('syntaxInvalid')}</p> : null}
          </div>
        ) : null}
        <div className="flex justify-end">
          <Button type="button" disabled={!tag} onClick={() => { if (paramSel && tab === 'basic') setSample(paramKey, sample); onOpenChange(false); onSave(tag); }}>
            {saveLabel}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** "Personalize": the button that opens the dialog and hands back the chosen {{tag}} to put in an email or SMS. */
export function VariablePicker({ onPick, disabled, title }: { onPick: (tag: string) => void; disabled?: boolean; title?: string }) {
  const t = useTranslations('EmailEditor');
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button type="button" variant="outline" size="sm" disabled={disabled} title={title} onClick={() => setOpen(true)}>
        <Braces className="size-4" /> {t('personalize')}
      </Button>
      <VariableDialog open={open} onOpenChange={setOpen} title={t('personalize')} description={t('personalizeHint')} saveLabel={t('personalizeInsert')} onSave={onPick} />
    </>
  );
}
