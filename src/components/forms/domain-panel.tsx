'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useState } from 'react';
import { ExternalLink, Loader2, Plus } from 'lucide-react';
import { toast } from 'sonner';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import type { DomainView } from '@/lib/domains/http';
import { formPath, suggestPath } from '@/lib/domains/names';
import { cn } from '@/lib/utils';
import { CopyBox } from './copy-box';

interface Address {
  formId: string;
  domainId: string;
  path: string;
  formName: string;
}

interface State {
  domains: DomainView[];
  addresses: Address[];
}

/** A lead form's "Custom domain" tab: which connected domain it sits on, and at what path. */
export function DomainPanel({ formId, publicId, formName, published, botCheck, canEdit }: { formId: string; publicId: string; formName: string; published: boolean; botCheck: boolean; canEdit: boolean }) {
  const t = useTranslations('Forms.domain');
  const d = useTranslations('Settings.domains');
  const share = useTranslations('Forms.share');
  const [state, setState] = useState<State | null>(null);
  const [picked, setPicked] = useState<{ domainId: string; path: string } | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    const r = await fetch('/api/account/domains', { cache: 'no-store' }).catch(() => null);
    setState(r?.ok ? ((await r.json()) as State) : { domains: [], addresses: [] });
  }, []);
  useEffect(() => {
    const first = setTimeout(() => void load(), 0);
    return () => clearTimeout(first);
  }, [load]);

  if (!state) return <Loader2 className="text-muted-foreground size-5 animate-spin" />;

  const mine = state.addresses.find((a) => a.formId === formId);
  const live = state.domains.filter((x) => x.status === 'active');
  const domains = state.domains.filter((x) => x.status !== 'removed');
  const others = (domainId: string) => state.addresses.filter((a) => a.domainId === domainId && a.formId !== formId);
  const startOn = (domainId: string) => ({ domainId, path: mine?.domainId === domainId ? mine.path : suggestPath(others(domainId).map((a) => a.path), formName) });
  // What was clicked, else where the form is now, else the first live domain.
  const fallback = mine?.domainId ?? live[0]?.id;
  const choice = picked ?? (fallback ? startOn(fallback) : null);
  const domain = live.find((x) => x.id === choice?.domainId);
  const path = choice ? formPath(choice.path, publicId) : null;
  const clash = domain && path ? others(domain.id).find((a) => a.path === path) : undefined;
  const home = domain ? others(domain.id).find((a) => a.path === '/') : undefined;
  const changed = !mine || mine.domainId !== domain?.id || mine.path !== path;
  const savedOn = mine ? state.domains.find((x) => x.id === mine.domainId) : undefined;
  const url = mine && savedOn ? `https://${savedOn.hostname}${mine.path === '/' ? '' : mine.path}` : null;
  const locked = !canEdit || saving || botCheck;

  async function send(method: 'PUT' | 'DELETE', body?: object) {
    setSaving(true);
    const r = await fetch(`/api/forms/${formId}/address`, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).catch(() => null);
    if (!r?.ok) {
      const code = ((await r?.json().catch(() => null)) as { error?: string } | null)?.error;
      toast.error(code === 'path_taken' ? d('error.path_taken') : d('error.other'));
    } else toast.success(method === 'PUT' ? t('saved') : t('removed'));
    await load();
    setPicked(null);
    setSaving(false);
  }

  return (
    <Card className="max-w-2xl">
      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold">{t('title')}</h3>
            <p className="text-muted-foreground text-xs">{t('description')}</p>
          </div>
          <Button size="sm" variant="outline" render={<Link href="/settings?tab=domains" />}>
            <Plus className="size-4" />
            {t('connect')}
          </Button>
        </div>

        {botCheck ? <p className="rounded-md bg-amber-500/10 p-2 text-xs text-amber-700 dark:text-amber-300">{share('domainBotCheck')}</p> : null}

        {domains.length === 0 ? (
          <p className="text-muted-foreground text-sm">{t('none')}</p>
        ) : (
          <div className="space-y-2" role="radiogroup" aria-label={t('title')}>
            {domains.map((x) => (
              <label key={x.id} className={cn('flex items-center gap-3 rounded-lg border p-3 text-sm', x.id === domain?.id && 'border-primary', x.status !== 'active' && 'opacity-60')}>
                <input type="radio" name="form-domain" className="accent-primary" checked={x.id === domain?.id} disabled={locked || x.status !== 'active'} onChange={() => setPicked(startOn(x.id))} />
                <span className="min-w-0 flex-1 break-all font-medium">{x.hostname}</span>
                <Badge variant={x.status === 'active' ? 'default' : 'secondary'}>{d(`status.${x.status}`)}</Badge>
              </label>
            ))}
          </div>
        )}

        {domain && choice ? (
          <form
            className="space-y-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (path && !clash) void send('PUT', { domainId: domain.id, path });
            }}
          >
            <label className="block space-y-1 text-sm">
              <span className="font-medium">{t('path')}</span>
              <span className="flex items-center gap-1">
                <span className="text-muted-foreground max-w-[50%] truncate text-sm">{domain.hostname}</span>
                <Input className="min-w-0 flex-1" value={choice.path} maxLength={100} disabled={locked} onChange={(e) => setPicked({ domainId: domain.id, path: e.target.value })} />
              </span>
            </label>
            {!path ? (
              <p className="text-destructive text-xs">{t('badPath')}</p>
            ) : clash ? (
              <p className="text-destructive text-xs">{t('taken', { path, form: clash.formName })}</p>
            ) : home && path !== '/' ? (
              <p className="text-muted-foreground text-xs">{t('rootTaken', { form: home.formName })}</p>
            ) : null}
            <Button type="submit" size="sm" disabled={locked || !path || !!clash || !changed}>
              {saving ? <Loader2 className="size-4 animate-spin" /> : null}
              {t('save')}
            </Button>
          </form>
        ) : null}

        {url ? (
          <div className="space-y-2 border-t pt-3">
            <p className="text-sm font-medium">{t('current')}</p>
            <CopyBox value={url} />
            {!published ? <p className="text-xs text-amber-700 dark:text-amber-300">{share('notPublished')}</p> : null}
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" render={<a href={url} target="_blank" rel="noopener" />}>
                <ExternalLink className="size-4" />
                {t('open')}
              </Button>
              <Button size="sm" variant="ghost" disabled={!canEdit || saving} onClick={() => void send('DELETE')}>
                {t('remove')}
              </Button>
            </div>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
