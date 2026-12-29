'use client';

// The welcome message when it is an SMS or an email: the template (of that channel), then its variables mapped to the
// form's fields. A transactional template's parameters ({{param.order_id}}) must be mapped. Contact tags
// ({{first_name}}, custom fields) are filled from the lead's saved contact unless a form field is picked instead.

import { useTranslations } from 'next-intl';

import { ResourceSelect } from '@/components/automations/resource-select';
import type { Resource } from '@/components/automations/use-automation-resources';
import type { FormSettings } from '@/lib/forms/types';
import { contactTagKey } from '@/lib/templates/contact-values';
import { parseTag } from '@/lib/templates/variable-tags';
import { cn } from '@/lib/utils';
import type { ReadyTemplate } from './use-ready-templates';
import { TemplatePreview, WelcomeParams, type ParamChoice } from './welcome-params';

type Welcome = NonNullable<FormSettings['welcomeTemplate']>;
type Channel = 'sms' | 'email';

const CONTACT_LABELS: Record<string, string> = {
  first_name: 'welcomeTagFirstName',
  last_name: 'welcomeTagLastName',
  name: 'welcomeTagName',
  phone: 'welcomeTagPhone',
  email: 'welcomeTagEmail',
  company: 'welcomeTagCompany',
};

// {{param.x | default: "y"}} as the {{x}} the preview and the rows work with.
const plain = (text: string) => text.replace(/\{\{\s*param\.([a-z0-9_]+)[^{}]*\}\}/g, '{{$1}}');

export function ChannelWelcome({
  channel,
  templates,
  value,
  choices,
  disabled,
  hasPhone,
  hasEmail,
  onChange,
}: {
  channel: Channel;
  templates: Resource<ReadyTemplate>;
  value: Welcome | undefined;
  choices: ParamChoice[];
  disabled: boolean;
  hasPhone: boolean;
  hasEmail: boolean;
  onChange: (next: Welcome | undefined) => void;
}) {
  const t = useTranslations('Forms.settings');
  const picked = value?.channel === channel ? value.templateId : undefined;
  const detail = picked ? templates.items.find((x) => x.id === picked) : undefined;
  const transactional = detail?.category === 'transactional';
  const keys = transactional ? detail.params.map((p) => p.key) : [];
  const values = value?.values ?? {};
  const contactValues = value?.contactValues ?? {};
  const tags = detail?.contactTags ?? [];

  const tagLabel = (key: string) => (CONTACT_LABELS[key] ? t(CONTACT_LABELS[key]) : key.replace(/^custom:/, ''));

  function choose(id: string) {
    if (!id) return onChange(undefined);
    const tpl = templates.items.find((x) => x.id === id);
    // Start with the first parameter on the visitor's name; the rest are picked below.
    const first = tpl?.category === 'transactional' ? tpl.params[0]?.key : undefined;
    onChange({ channel, name: tpl?.name ?? '', language: '', templateId: id, values: first ? { [first]: '{{name}}' } : {} });
  }

  // A contact or other automatic tag in the preview, named instead of shown as written.
  function renderTag(inner: string) {
    const mapping = parseTag(inner);
    if (!mapping) return null;
    const key = contactTagKey(inner);
    const own = key ? (contactValues[key] ?? '').trim() : '';
    const field = choices.find((c) => c.token === own);
    if (own && !field) return <span className="font-medium">{own}</span>;
    const fallback = 'fallback' in mapping && mapping.fallback ? ` · “${mapping.fallback}”` : '';
    const label = field
      ? field.label
      : key
        ? `${tagLabel(key)}${fallback}`
        : t(mapping.type === 'datetime' ? 'welcomeTagDate' : mapping.type === 'rotate' ? 'welcomeTagRotating' : mapping.value === 'name' ? 'welcomeTagBusiness' : 'welcomeTagTeammate');
    return <span className={cn('rounded px-1 font-medium', field ? 'bg-primary/10 text-primary' : 'bg-muted text-muted-foreground')}>{`{{${label}}}`}</span>;
  }

  return (
    <>
      <ResourceSelect
        resource={templates}
        value={picked ?? ''}
        onChange={choose}
        disabled={disabled}
        placeholder={t('welcomeNone')}
        label={t('welcome')}
        emptyText={t('welcomeNoTemplates')}
        options={templates.items.map((x) => ({ value: x.id, label: `${x.name} · ${x.category === 'transactional' ? t('welcomeTransactional') : t('welcomeMarketing')}` }))}
      />
      {picked && templates.loaded && !templates.loading && !detail ? <p className="mt-2 text-xs text-amber-600">{t('welcomeNotReady')}</p> : null}
      {detail ? (
        <>
          <TemplatePreview
            template={{ header: detail.subject ? plain(detail.subject) : undefined, body: plain(detail.body), variables: keys }}
            params={keys.map((k) => values[k] ?? '')}
            choices={choices}
            badge={t('welcomeReady')}
            renderTag={renderTag}
          />
          {transactional ? (
            <WelcomeParams
              variables={keys}
              params={keys.map((k) => values[k] ?? '')}
              choices={choices}
              disabled={disabled}
              onChange={(next) => onChange({ ...(value as Welcome), values: Object.fromEntries(keys.map((k, i) => [k, next[i] ?? ''])) })}
            />
          ) : (
            <p className="mt-2 text-xs text-muted-foreground">{t('welcomeMarketingNote')}</p>
          )}
          <WelcomeParams
            variables={tags.map((x) => x.key)}
            labels={tags.map((x) => tagLabel(x.key))}
            optional={{ empty: t('welcomeFromContact'), hint: t('welcomeContactHint') }}
            params={tags.map((x) => contactValues[x.key] ?? '')}
            choices={choices}
            disabled={disabled}
            onChange={(next) =>
              onChange({ ...(value as Welcome), contactValues: Object.fromEntries(tags.flatMap((x, i) => (next[i] ? [[x.key, next[i]]] : []))) })
            }
          />
        </>
      ) : null}
      {channel === 'sms' && !hasPhone ? <p className="mt-2 text-xs text-amber-600">{t('welcomeNeedsPhone')}</p> : null}
      {channel === 'email' && !hasEmail ? <p className="mt-2 text-xs text-amber-600">{t('welcomeNeedsEmail')}</p> : null}
    </>
  );
}
