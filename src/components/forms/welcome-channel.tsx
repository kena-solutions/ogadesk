'use client';

// The welcome message when it is an SMS or an email: the template (of that channel), then its variables mapped to the
// form's fields. A transactional template has parameters ({{param.order_id}}) to map; a marketing one is filled from
// the lead's contact details, so there is nothing to map.

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';

import type { FormSettings } from '@/lib/forms/types';
import { selectCls } from './settings-row';
import { TemplatePreview, WelcomeParams, type ParamChoice } from './welcome-params';

type Welcome = NonNullable<FormSettings['welcomeTemplate']>;
type Channel = 'sms' | 'email';

interface Summary { id: string; name: string; status: string; category: string | null }
interface Detail extends Summary { body: string; subject?: string; params: { key: string; sample: string }[] }

const asDetail = (x: Detail): Detail => ({ ...x, params: Array.isArray(x.params) ? x.params : [], body: x.body ?? '' });

export function ChannelWelcome({
  channel,
  value,
  choices,
  disabled,
  hasPhone,
  hasEmail,
  onChange,
}: {
  channel: Channel;
  value: Welcome | undefined;
  choices: ParamChoice[];
  disabled: boolean;
  hasPhone: boolean;
  hasEmail: boolean;
  onChange: (next: Welcome | undefined) => void;
}) {
  const t = useTranslations('Forms.settings');
  // Each answer is kept with what it was asked for, so a stale one is never shown for another channel or template.
  const [loadedList, setList] = useState<{ channel: Channel; items: Summary[] } | null>(null);
  const [loadedDetail, setDetail] = useState<{ key: string; item: Detail | null } | null>(null);
  const picked = value?.channel === channel ? value.templateId : undefined;

  useEffect(() => {
    let cancelled = false;
    void fetch(`/api/templates/${channel}`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : { templates: [] }))
      .then((d: { templates?: Summary[] }) => !cancelled && setList({ channel, items: (d.templates ?? []).filter((x) => x.status === 'ready') }))
      .catch(() => !cancelled && setList({ channel, items: [] }));
    return () => {
      cancelled = true;
    };
  }, [channel]);

  useEffect(() => {
    if (!picked) return;
    let cancelled = false;
    const key = `${channel}:${picked}`;
    void fetch(`/api/templates/${channel}?id=${picked}`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { template?: Detail } | null) => !cancelled && setDetail({ key, item: d?.template ? asDetail(d.template) : null }))
      .catch(() => !cancelled && setDetail({ key, item: null }));
    return () => {
      cancelled = true;
    };
  }, [channel, picked]);

  const list = loadedList?.channel === channel ? loadedList.items : null;
  const detail = picked && loadedDetail?.key === `${channel}:${picked}` ? loadedDetail.item : null;
  const transactional = detail?.category === 'transactional';
  const keys = transactional ? detail.params.map((p) => p.key) : [];
  const values = value?.values ?? {};

  async function choose(id: string) {
    if (!id) return onChange(undefined);
    const name = list?.find((x) => x.id === id)?.name ?? '';
    // Start with the first parameter on the visitor's name; the rest are picked below.
    const res = await fetch(`/api/templates/${channel}?id=${id}`, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    const tpl = res?.template ? asDetail(res.template as Detail) : null;
    const first = tpl?.category === 'transactional' ? tpl.params[0]?.key : undefined;
    onChange({ channel, name, language: '', templateId: id, values: first ? { [first]: '{{name}}' } : {} });
  }

  return (
    <>
      <select className={selectCls} disabled={disabled} value={picked ?? ''} onChange={(e) => void choose(e.target.value)}>
        <option value="">{t('welcomeNone')}</option>
        {(list ?? []).map((x) => (
          <option key={x.id} value={x.id}>
            {x.name} · {x.category === 'transactional' ? t('welcomeTransactional') : t('welcomeMarketing')}
          </option>
        ))}
      </select>
      {list && list.length === 0 ? <p className="mt-2 text-xs text-muted-foreground">{t('welcomeNoTemplates')}</p> : null}
      {picked && list && !detail && !list.some((x) => x.id === picked) ? <p className="mt-2 text-xs text-amber-600">{t('welcomeNotReady')}</p> : null}
      {detail ? (
        <>
          <TemplatePreview
            template={{ header: detail.subject, body: detail.body.replace(/\{\{\s*param\.([a-z0-9_]+)[^}]*\}\}/g, '{{$1}}'), variables: keys }}
            params={keys.map((k) => values[k] ?? '')}
            choices={choices}
            badge={t('welcomeReady')}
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
        </>
      ) : null}
      {channel === 'sms' && !hasPhone ? <p className="mt-2 text-xs text-amber-600">{t('welcomeNeedsPhone')}</p> : null}
      {channel === 'email' && !hasEmail ? <p className="mt-2 text-xs text-amber-600">{t('welcomeNeedsEmail')}</p> : null}
    </>
  );
}
