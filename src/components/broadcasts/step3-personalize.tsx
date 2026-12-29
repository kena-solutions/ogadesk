'use client';

import { useEffect, useMemo, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { Contact, CustomField, MessageTemplate, Tag } from '@/types';
import { Button } from '@/components/ui/button';
import { UrlInput } from '@/components/ui/url-input';
import { VariableMappingCard } from '@/components/broadcasts/variable-mapping-card';
import { useAuth } from '@/hooks/use-auth';
import { useFeatureGate } from '@/hooks/use-feature-gate';
import {
  isComplete,
  loadResolveData,
  resolveVariable,
  type ResolveData,
  type VariableMapping,
} from '@/lib/broadcasts/params';
import { ArrowLeft, ArrowRight, ChevronLeft, ChevronRight, Eye, ImageIcon, Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { extractTemplateVariables } from '@/lib/whatsapp/template-validators';
import type { AudienceConfig } from '@/lib/broadcast-audience';
import { fetchPreviewContacts } from '@/lib/broadcast-preview';

interface Step3Props {
  template: MessageTemplate;
  /** Who the broadcast goes to; the preview steps through them. */
  audience: AudienceConfig;
  variables: Record<string, VariableMapping>;
  onUpdate: (variables: Record<string, VariableMapping>) => void;
  /** Media URL for an IMAGE/VIDEO/DOCUMENT header, when the template has one. */
  headerMediaUrl: string;
  onHeaderMediaUrlChange: (url: string) => void;
  onNext: () => void;
  onBack: () => void;
}

const MEDIA_HEADER_TYPES = ['image', 'video', 'document'] as const;
type MediaHeaderType = (typeof MEDIA_HEADER_TYPES)[number];

function isMediaHeaderType(value: unknown): value is MediaHeaderType {
  return MEDIA_HEADER_TYPES.includes(value as MediaHeaderType);
}

function isValidHttpUrl(value: string): boolean {
  try {
    const u = new URL(value);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

const SAMPLE_CONTACT: Contact = {
  id: 'sample',
  user_id: '',
  account_id: '',
  name: 'John Doe',
  phone: '+1234567890',
  email: 'john@example.com',
  company: 'Acme Corp',
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
};

export function Step3Personalize({
  template,
  audience,
  variables,
  onUpdate,
  headerMediaUrl,
  onHeaderMediaUrlChange,
  onNext,
  onBack,
}: Step3Props) {
  const t = useTranslations('Broadcasts.wizard');
  const { accountId } = useAuth();
  const smart = useFeatureGate()('action.smartVariables');
  const language = template.language ?? 'en_US';
  const [tags, setTags] = useState<Tag[]>([]);
  const [customFields, setCustomFields] = useState<CustomField[]>([]);
  const [loadingFields, setLoadingFields] = useState(true);
  const [previewContacts, setPreviewContacts] = useState<Contact[]>([]);
  const [previewIndex, setPreviewIndex] = useState(0);
  const [previewData, setPreviewData] = useState<ResolveData | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(true);
  const previewContact = previewContacts[previewIndex] ?? null;

  // The choices saved on the template fill in the blanks nobody has chosen yet in this broadcast; each can still be changed.
  const saved = template.variable_defaults;
  const hasSaved = !!saved && Object.keys(saved).length > 0;
  useEffect(() => {
    if (!saved) return;
    const missing = Object.keys(saved).filter((k) => !variables[k]);
    if (missing.length === 0) return;
    onUpdate({ ...Object.fromEntries(missing.map((k) => [k, saved[k]!])), ...variables });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [template.id]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const db = createClient();
      const [{ data }, { data: tagRows }] = await Promise.all([
        db.from('custom_fields').select('*').order('field_name'),
        db.from('tags').select('*').order('name'),
      ]);
      if (cancelled) return;
      setTags(tagRows ?? []);
      setCustomFields(data ?? []);
      setLoadingFields(false);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // The selected audience, for the live preview. Sample data when it is empty.
  useEffect(() => {
    if (!accountId) return;
    let cancelled = false;
    (async () => {
      const supabase = createClient();
      try {
        const contacts = await fetchPreviewContacts(supabase, audience);
        const data = await loadResolveData(supabase, {
          accountId,
          contactIds: contacts.map((c) => c.id),
          language,
        });
        if (cancelled) return;
        setPreviewContacts(contacts);
        setPreviewData(data);
        setPreviewIndex(0);
      } catch (err) {
        console.error('[broadcast] could not load the preview contacts:', err);
      }
      if (!cancelled) setLoadingPreview(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [audience, accountId, language]);

  // Positional {{1}} or named {{customer_name}} placeholders.
  const placeholders = useMemo(
    () => extractTemplateVariables(template.body_text).map((k) => `{{${k}}}`),
    [template.body_text],
  );

  // Templates with an IMAGE/VIDEO/DOCUMENT header need a media URL at
  // send time - Meta requires the media component on every delivery and
  // rejects the broadcast without it. The field is hidden for text-only
  // headers.
  const mediaHeaderType = isMediaHeaderType(template.header_type)
    ? template.header_type
    : null;

  // Seed the field with the template's stored sample URL the first time
  // we land on a media-header template, so the common "reuse the
  // approved media" case needs no typing. Only seeds when empty to avoid
  // clobbering a URL the user already edited.
  useEffect(() => {
    if (mediaHeaderType && !headerMediaUrl && template.header_media_url) {
      onHeaderMediaUrlChange(template.header_media_url);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mediaHeaderType, template.header_media_url]);

  const headerMediaError = useMemo<'missing' | 'invalid' | null>(() => {
    if (!mediaHeaderType) return null;
    const value = headerMediaUrl.trim();
    if (!value) return 'missing';
    if (!isValidHttpUrl(value)) return 'invalid';
    return null;
  }, [mediaHeaderType, headerMediaUrl]);

  /** Blocks Next until every placeholder has everything its value needs. */
  const unmappedKeys = useMemo(
    () => placeholders.filter((p) => !isComplete(variables[p.replace(/^\{\{|\}\}$/g, '')])),
    [placeholders, variables],
  );

  /** The message as the previewed contact would get it now. */
  const previewText = useMemo(() => {
    const contact = previewContact ?? {
      ...SAMPLE_CONTACT,
      name: t('personalize.sampleName'),
      company: t('personalize.sampleCompany'),
    };

    let text = template.body_text;
    for (const placeholder of placeholders) {
      const mapping = variables[placeholder.replace(/^\{\{|\}\}$/g, '')];
      const value = mapping && previewData ? resolveVariable(mapping, contact, previewData) : '';
      text = text.replaceAll(placeholder, value || placeholder);
    }
    return text;
  }, [template.body_text, variables, placeholders, previewContact, previewData, t]);

  const usesClock = Object.values(variables).some((v) => v.type === 'datetime' || (v.type === 'rotate' && v.value === 'weekday') || (v.type === 'custom_field' && !!v.format));

  const previewLabel = previewContact
    ? previewContact.name || previewContact.phone
    : t('personalize.previewSample');

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold text-foreground">{t('personalize.title')}</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {t('personalize.subtitle')}
        </p>
        {hasSaved && <p className="mt-1 text-sm text-muted-foreground">{t('personalize.prefilled')}</p>}
      </div>

      {mediaHeaderType && (
        <div className="rounded-xl border border-border bg-card/50 p-4">
          <div className="mb-3 flex items-center gap-2">
            <ImageIcon className="h-4 w-4 text-primary" />
            <p className="text-sm font-medium text-foreground">{t('personalize.headerImage')}</p>
            <span className="inline-flex items-center rounded-md bg-primary/10 px-2 py-0.5 text-xs font-medium uppercase text-primary">
              {mediaHeaderType}
            </span>
          </div>
          <label className="mb-1.5 block text-xs font-medium text-muted-foreground">
            {t('personalize.imageUrl')}
          </label>
          <UrlInput
            value={headerMediaUrl}
            onChange={onHeaderMediaUrlChange}
            placeholder={t('personalize.imageUrlPlaceholder')}
            inputClassName="border-border bg-muted text-foreground placeholder:text-muted-foreground"
          />
          <p className="mt-1.5 text-xs text-muted-foreground">
            {t('personalize.headerImageDesc')}
          </p>
          {mediaHeaderType === 'image' &&
            headerMediaError === null &&
            headerMediaUrl.trim() && (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={headerMediaUrl.trim()}
                alt={t('personalize.headerPreviewAlt')}
                className="mt-3 max-h-40 rounded-lg border border-border object-contain"
              />
            )}
          {headerMediaError && (
            <p className="mt-1.5 text-xs text-amber-700 dark:text-amber-300">
              {headerMediaError === 'missing'
                ? t('personalize.mediaUrlRequired')
                : t('personalize.mediaUrlInvalid')}
            </p>
          )}
        </div>
      )}

      {placeholders.length === 0 && !mediaHeaderType ? (
        <div className="rounded-xl border border-border bg-card/50 p-6 text-center">
          <p className="text-sm text-muted-foreground">
            {t('personalize.noPreview')}
          </p>
        </div>
      ) : placeholders.length === 0 ? null : (
        <div className="space-y-4">
          {placeholders.map((placeholder) => {
            const key = placeholder.replace(/^\{\{|\}\}$/g, '');
            return (
              <VariableMappingCard
                key={placeholder}
                placeholder={placeholder}
                mapping={variables[key] ?? { type: 'static', value: '' }}
                onChange={(mapping) => onUpdate({ ...variables, [key]: mapping })}
                language={language}
                customFields={customFields}
                loadingFields={loadingFields}
                tags={tags}
                smart={smart}
              />
            );
          })}
        </div>
      )}

      {/* Live Preview - rendered as a WhatsApp-style bubble so the user
          sees approximately what the recipient will see. */}
      <div className="rounded-xl border border-border bg-card/50 p-4">
        <div className="mb-3 flex items-center gap-2">
          <Eye className="h-4 w-4 text-primary" />
          <p className="text-sm font-medium text-foreground">{t('personalize.preview')}</p>
          <span className="text-xs text-muted-foreground">({previewLabel})</span>
          {loadingPreview && (
            <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />
          )}
          {previewContacts.length > 1 && (
            <div className="ml-auto flex items-center gap-1">
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={t('personalize.previousContact')}
                disabled={previewIndex === 0}
                onClick={() => setPreviewIndex((i) => i - 1)}
              >
                <ChevronLeft className="h-4 w-4 rtl:rotate-180" />
              </Button>
              <span className="text-xs tabular-nums text-muted-foreground">
                {t('personalize.previewPosition', { current: previewIndex + 1, total: previewContacts.length })}
              </span>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={t('personalize.nextContact')}
                disabled={previewIndex >= previewContacts.length - 1}
                onClick={() => setPreviewIndex((i) => i + 1)}
              >
                <ChevronRight className="h-4 w-4 rtl:rotate-180" />
              </Button>
            </div>
          )}
        </div>
        <div className="rounded-lg bg-[#0e1a12] p-3">
          <div className="ml-auto max-w-[85%] rounded-lg bg-primary/30 px-3 py-2 shadow-sm">
            <p className="whitespace-pre-wrap text-sm text-primary">
              {previewText}
            </p>
          </div>
        </div>
        {usesClock && <p className="mt-2 text-xs text-muted-foreground">{t('personalize.calculatedAtSend')}</p>}
      </div>

      {unmappedKeys.length > 0 && (
        <div className="rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
          {t.rich('personalize.unmappedWarning', {
            keys: unmappedKeys.join(', '),
            mono: (chunks) => <span className="font-mono font-semibold">{chunks}</span>,
          })}
        </div>
      )}

      <div className="flex items-center justify-between border-t border-border pt-4">
        <Button
          variant="outline"
          onClick={onBack}
          className="border-border text-muted-foreground"
        >
          <ArrowLeft className="h-4 w-4" />
          {t('back')}
        </Button>
        <Button
          onClick={onNext}
          disabled={unmappedKeys.length > 0 || headerMediaError !== null}
          className="bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
        >
          {t('next')}
          <ArrowRight className="h-4 w-4" />
        </Button>
      </div>
    </div>
  );
}
