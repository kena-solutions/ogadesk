'use client';

import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useState } from 'react';
import { Check, Copy, ExternalLink, Loader2, RefreshCw, Trash2 } from 'lucide-react';
import { toast } from 'sonner';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { useAuth } from '@/hooks/use-auth';
import { useFeatureGate } from '@/hooks/use-feature-gate';
import type { DomainView } from '@/lib/domains/http';
import { isRootDomain, ownHostname } from '@/lib/domains/names';
import { cn } from '@/lib/utils';

interface State {
  enabled: boolean;
  rootAvailable: boolean;
  domains: DomainView[];
  limit: number | null;
  used: number;
  forms: { id: string; name: string; kind: string }[];
}

const ERRORS = ['unavailable', 'invalid', 'taken', 'not_found', 'not_ready', 'provider', 'plan_limit'] as const;

/** Settings → Branding: the business's own domains its forms are served from. */
export function DomainsCard() {
  const featureOn = useFeatureGate();
  return featureOn('settings.domains') ? <Domains /> : null;
}

/** A value with a copy button, small enough for a table cell. */
function Copyable({ value }: { value: string }) {
  const t = useTranslations('Forms.share');
  const [done, setDone] = useState(false);
  return (
    <span className="flex items-start gap-1">
      <code className="min-w-0 break-all font-mono text-xs">{value}</code>
      <Button
        size="icon-xs"
        variant="ghost"
        aria-label={done ? t('copied') : t('copy')}
        title={done ? t('copied') : t('copy')}
        onClick={async () => {
          await navigator.clipboard.writeText(value);
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        }}
      >
        {done ? <Check className="size-3" /> : <Copy className="size-3" />}
      </Button>
    </span>
  );
}

/** Where a domain is on the way to being live, with the current step's content under it. */
function Steps({ labels, current, children }: { labels: string[]; current: number; children: React.ReactNode }) {
  return (
    <ol className="space-y-2">
      {labels.map((label, i) => (
        <li key={label} className="flex gap-2.5">
          <span
            className={cn(
              'flex size-5 shrink-0 items-center justify-center rounded-full border text-[11px] font-medium',
              i < current && 'border-primary bg-primary text-primary-foreground',
              i === current && 'border-primary text-primary',
              i > current && 'border-border text-muted-foreground',
            )}
          >
            {i < current ? <Check className="size-3" /> : i + 1}
          </span>
          <div className="min-w-0 flex-1 space-y-2">
            <p className={cn('text-sm', i === current ? 'font-medium' : 'text-muted-foreground')} aria-current={i === current ? 'step' : undefined}>
              {label}
            </p>
            {i === current ? children : null}
          </div>
        </li>
      ))}
    </ol>
  );
}

function Domains() {
  const t = useTranslations('Settings.domains');
  const locale = useLocale();
  const { canEditSettings } = useAuth();
  const [state, setState] = useState<State | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [hostname, setHostname] = useState('');
  const [removing, setRemoving] = useState<DomainView | null>(null);

  const load = useCallback(async () => {
    const r = await fetch('/api/account/domains', { cache: 'no-store' }).catch(() => null);
    if (r?.ok) setState((await r.json()) as State);
  }, []);
  useEffect(() => {
    const first = setTimeout(() => void load(), 0);
    return () => clearTimeout(first);
  }, [load]);

  /** One change, then the list again. Returns the domain as it now is, or null when it failed. */
  async function act(key: string, url: string, method: 'POST' | 'DELETE', body?: object): Promise<{ domain?: DomainView } | null> {
    setBusy(key);
    const r = await fetch(url, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).catch(() => null);
    const json = (await r?.json().catch(() => null)) as { domain?: DomainView; error?: string; code?: string } | null;
    if (!r?.ok) {
      const code = ERRORS.find((c) => c === json?.code || c === json?.error);
      toast.error(code ? t(`error.${code}`) : t('error.other'));
    }
    await load();
    setBusy(null);
    return r?.ok ? json ?? {} : null;
  }

  const waitingText = (d: DomainView) => (d.waiting ? t(`waiting.${d.waiting}`, { target: d.target }) : null);

  /** "Check now" always says what it found. */
  async function check(d: DomainView) {
    const next = (await act(d.id, `/api/account/domains/${d.id}`, 'POST', { action: 'check' }))?.domain;
    if (!next) return;
    if (next.status === 'active') toast.success(t('nowLive', { domain: next.hostname }));
    else if (next.status === 'review') toast.success(t('steps.review'));
    else toast.info(waitingText(next) ?? t(`status.${next.status}`));
  }

  // Nothing to show until the platform offers domains (and none were added while it did).
  if (!state || (!state.enabled && state.domains.length === 0)) return null;

  const full = state.limit !== null && state.used >= state.limit;
  const typed = ownHostname(hostname);
  const root = !!typed && isRootDomain(typed);
  const locked = !canEditSettings || !!busy;
  const spinner = (key: string) => (busy === key ? <Loader2 className="size-4 animate-spin" /> : null);

  const records = (d: DomainView) => (
    <div className="space-y-1.5">
      <p className="text-muted-foreground text-xs">{t('recordsIntro', { zone: d.zone })}</p>
      <div className="overflow-x-auto rounded-md border">
        <table className="w-full text-left text-xs">
          <thead className="text-muted-foreground bg-muted/50">
            <tr>
              <th className="p-2 font-medium">{t('dns.type')}</th>
              <th className="p-2 font-medium">{t('dns.name')}</th>
              <th className="p-2 font-medium">{t('dns.value')}</th>
            </tr>
          </thead>
          <tbody>
            {d.dns.map((r) => (
              <tr key={r.type} className="border-t align-top">
                <td className="p-2 font-medium">
                  <span className="flex items-center gap-1">
                    {r.type}
                    {r.found ? <Check className="text-primary size-3.5" aria-label={t('dns.found')} /> : null}
                  </span>
                </td>
                <td className="p-2"><Copyable value={r.name} /></td>
                <td className="p-2"><Copyable value={r.value} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-muted-foreground text-xs">{t('recordsNote', { full: d.dns[0]?.full ?? d.hostname })}</p>
    </div>
  );

  const review = (d: DomainView) => (
    <div className="space-y-2">
      <p className="text-muted-foreground text-xs">{t('reviewHint')}</p>
      <div className="max-h-56 overflow-auto rounded-md border">
        <table className="w-full text-left text-xs">
          <tbody>
            {[...(d.records ?? []), ...(d.failedRecords ?? [])].map((r, i) => (
              <tr key={i} className={cn('border-b last:border-0', i >= (d.records?.length ?? 0) && 'text-destructive')}>
                <td className="p-1.5 font-medium">{r.type}</td>
                <td className="break-all p-1.5">{r.name}</td>
                <td className="break-all p-1.5">{r.priority !== undefined ? `${r.priority} ` : ''}{r.content}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {d.records?.length === 0 ? <p className="text-muted-foreground text-xs">{t('noRecords')}</p> : null}
      {d.failedRecords?.length ? <p className="text-destructive text-xs">{t('failedRecords')}</p> : null}
      <Button size="sm" disabled={locked} onClick={() => void act(d.id, `/api/account/domains/${d.id}`, 'POST', { action: 'confirm' })}>
        {spinner(d.id)}
        {t('confirm')}
      </Button>
    </div>
  );

  const progress = (d: DomainView) => {
    const rootDomain = d.kind === 'root';
    const labels = (rootDomain ? (['txt', 'review', 'nameservers', 'live'] as const) : (['records', 'certificate', 'live'] as const)).map((s) => t(`steps.${s}`));
    const current = rootDomain ? (d.status === 'review' ? 1 : d.status === 'pending' ? 2 : 0) : d.waiting === 'certificate' ? 1 : 0;
    return (
      <Steps labels={labels} current={current}>
        {d.status === 'review' ? review(d) : null}
        {d.dns.length ? records(d) : null}
        {rootDomain && d.status === 'pending' && d.nameservers?.length ? (
          <div className="space-y-1">
            <p className="text-muted-foreground text-xs">{t('nameservers')}</p>
            {d.nameservers.map((n) => <Copyable key={n} value={n} />)}
          </div>
        ) : null}
        {waitingText(d) ? (
          <p className="rounded-md bg-amber-500/10 p-2 text-xs text-amber-700 dark:text-amber-300">
            {waitingText(d)}
            {d.checkedAt ? ` ${t('checkedAt', { time: new Date(d.checkedAt).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' }) })}` : ''}
          </p>
        ) : null}
        {d.status !== 'review' ? (
          <Button size="sm" variant="outline" disabled={locked} onClick={() => void check(d)}>
            {busy === d.id ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}
            {t('check')}
          </Button>
        ) : null}
      </Steps>
    );
  };

  const row = (d: DomainView) => (
    <div key={d.id} className="space-y-3 rounded-lg border p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 break-all text-sm font-medium">{d.hostname}</span>
        <Badge variant={d.status === 'active' ? 'default' : d.status === 'failed' ? 'destructive' : 'secondary'}>{t(`status.${d.status}`)}</Badge>
        <span className="ml-auto flex gap-1">
          {d.status === 'active' ? (
            <Button size="icon-sm" variant="ghost" aria-label={t('open')} title={t('open')} render={<a href={`https://${d.hostname}`} target="_blank" rel="noopener" />}>
              <ExternalLink className="size-4" />
            </Button>
          ) : null}
          {d.status === 'removed' ? (
            <Button size="sm" variant="outline" disabled={locked} onClick={() => void act(d.id, '/api/account/domains', 'POST', { hostname: d.hostname })}>
              {t('addAgain')}
            </Button>
          ) : (
            <Button size="icon-sm" variant="ghost" aria-label={t('remove')} title={t('remove')} disabled={locked} onClick={() => setRemoving(d)}>
              <Trash2 className="size-4" />
            </Button>
          )}
        </span>
      </div>

      {d.status === 'removed' ? (
        <p className="text-muted-foreground text-xs">{t('removedNote')}</p>
      ) : d.status === 'failed' ? (
        <div className="space-y-2">
          <p className="text-muted-foreground text-xs">{t('failedNote')}</p>
          <Button size="sm" variant="outline" disabled={locked} onClick={() => void check(d)}>
            {busy === d.id ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}
            {t('check')}
          </Button>
        </div>
      ) : d.status !== 'active' ? (
        progress(d)
      ) : state.forms.length > 0 ? (
        <label className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-muted-foreground">{t('homeForm')}</span>
          <select className="border-input bg-background h-8 min-w-48 rounded-lg border px-2 text-sm" disabled={locked} value={d.homeFormId ?? ''} onChange={(e) => void act(d.id, `/api/account/domains/${d.id}`, 'POST', { action: 'home', formId: e.target.value || null })}>
            <option value="">{t('homeNone')}</option>
            {state.forms.filter((f) => f.kind === 'lead').map((f) => (
              <option key={f.id} value={f.id}>{f.name}</option>
            ))}
          </select>
        </label>
      ) : null}
    </div>
  );

  return (
    <div className="mt-6 space-y-3">
      <div>
        <h3 className="text-foreground text-base font-semibold">{t('title')}</h3>
        <p className="text-muted-foreground text-sm">{t('description')}</p>
      </div>
      <Card>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-sm font-medium">{t('ownTitle')}</p>
            {state.limit !== null ? <span className="text-muted-foreground ml-auto text-xs">{t('used', { used: state.used, limit: state.limit })}</span> : null}
          </div>
          {!state.enabled ? null : full ? (
            <p className="text-muted-foreground text-sm">
              {t('limitReached')} <Link href="/settings?tab=billing" className="text-primary underline">{t('upgrade')}</Link>
            </p>
          ) : (
            <form
              className="space-y-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (hostname.trim()) void act('add', '/api/account/domains', 'POST', { hostname }).then((ok) => ok && setHostname(''));
              }}
            >
              <div className="flex gap-2">
                <Input className="min-w-0 flex-1" value={hostname} disabled={locked} placeholder="forms.yourbusiness.com" aria-label={t('ownTitle')} onChange={(e) => setHostname(e.target.value)} />
                <Button type="submit" disabled={locked || !typed || (root && !state.rootAvailable)}>
                  {spinner('add')}
                  {t('add')}
                </Button>
              </div>
              {root ? <p className="rounded-md bg-amber-500/10 p-2 text-xs text-amber-700 dark:text-amber-300">{state.rootAvailable ? t('rootWarning', { domain: typed }) : t('rootUnavailable')}</p> : <p className="text-muted-foreground text-xs">{t('ownHint')}</p>}
            </form>
          )}
          {state.domains.map(row)}
          {!canEditSettings ? <p className="text-muted-foreground text-xs">{t('adminOnly')}</p> : null}
        </CardContent>
      </Card>

      <Dialog open={!!removing} onOpenChange={(o) => !o && setRemoving(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t('removeTitle', { domain: removing?.hostname ?? '' })}</DialogTitle>
            <DialogDescription>{removing?.kind === 'root' ? t('removeRoot') : t('removeText')}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRemoving(null)}>{t('cancel')}</Button>
            <Button
              variant="destructive"
              onClick={() => {
                const d = removing!;
                setRemoving(null);
                void act(d.id, `/api/account/domains/${d.id}`, 'DELETE');
              }}
            >
              {t('remove')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
