'use client';

import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useState } from 'react';
import { Check, Copy, Download, ExternalLink, Loader2, RefreshCw, Trash2 } from 'lucide-react';
import { toast } from 'sonner';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { useAuth } from '@/hooks/use-auth';
import { SettingsPanelHead } from '@/components/settings/settings-panel-head';
import { zoneFile, type DnsHost } from '@/lib/channels/email/zone';
import type { DomainView } from '@/lib/domains/http';
import { isRootDomain, ownHostname } from '@/lib/domains/names';
import { cn } from '@/lib/utils';

interface State {
  enabled: boolean;
  rootAvailable: boolean;
  domains: DomainView[];
  limit: number | null;
  used: number;
  addresses: { formId: string; domainId: string; path: string; formName: string }[];
}

const ERRORS = ['unavailable', 'invalid', 'taken', 'not_found', 'not_ready', 'provider', 'plan_limit'] as const;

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

/** Shortcuts to adding the records: the DNS host's own page, and a file to import there. */
function DnsHelp({ domain }: { domain: DomainView }) {
  const t = useTranslations('Settings.domains');
  const [host, setHost] = useState<DnsHost | null>(null);
  useEffect(() => {
    let cancelled = false;
    void fetch(`/api/account/domains/${domain.id}`)
      .then((r) => (r.ok ? (r.json() as Promise<{ host: DnsHost | null }>) : null))
      .then((d) => !cancelled && setHost(d?.host ?? null))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [domain.id]);

  function download() {
    const records = domain.dns.map((r) => ({ type: r.type, name: r.full, value: r.value }));
    const url = URL.createObjectURL(new Blob([zoneFile(records, domain.zone)], { type: 'text/plain' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${domain.hostname}-dns.txt`;
    a.click();
    URL.revokeObjectURL(url);
  }

  if (!host && !domain.dns.length) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {host ? (
        <Button size="sm" variant="outline" render={<a href={host.url} target="_blank" rel="noreferrer" />}>
          <ExternalLink className="size-3.5" />
          {t('openHost', { host: host.name })}
        </Button>
      ) : null}
      {domain.dns.length ? (
        <Button size="sm" variant="outline" onClick={download}>
          <Download className="size-3.5" />
          {t('download')}
        </Button>
      ) : null}
    </div>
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

/** Settings → Domains: the business's own domains its forms are served from. */
export function DomainsCard() {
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

  // While something is waiting and the page is in view, look again every 30 seconds.
  const waitingIds = canEditSettings ? (state?.domains.filter((d) => d.status === 'verifying' || d.status === 'pending').map((d) => d.id).join() ?? '') : '';
  useEffect(() => {
    if (!waitingIds) return;
    const timer = setInterval(async () => {
      if (document.visibilityState !== 'visible') return;
      for (const id of waitingIds.split(',')) {
        const r = await fetch(`/api/account/domains/${id}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'check' }) }).catch(() => null);
        const next = r?.ok ? ((await r.json()) as { domain: DomainView }).domain : null;
        if (next?.status === 'active') toast.success(t('nowLive', { domain: next.hostname }));
      }
      await load();
    }, 30_000);
    return () => clearInterval(timer);
  }, [waitingIds, load, t]);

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
    else toast.info(waitingText(next) ?? t(`status.${next.status}`));
  }

  const head = <SettingsPanelHead title={t('title')} description={t('description')} />;
  if (!state) return <section className="max-w-2xl">{head}<Loader2 className="text-muted-foreground size-5 animate-spin" /></section>;
  if (!state.enabled && state.domains.length === 0) return <section className="max-w-2xl">{head}<p className="text-muted-foreground text-sm">{t('error.unavailable')}</p></section>;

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

  const nameservers = (d: DomainView) => (
    <div className="space-y-2">
      {d.nameservers?.length ? (
        <>
          <p className="text-muted-foreground text-xs">{t('nameservers', { zone: d.zone })}</p>
          {d.nameservers.map((n) => <Copyable key={n} value={n} />)}
        </>
      ) : (
        <p className={cn('text-xs', d.stuck ? 'text-destructive' : 'text-muted-foreground')}>{d.stuck ? t('stuck') : t('preparing')}</p>
      )}
      {d.records?.length || d.failedRecords?.length ? (
        <details className="text-xs">
          <summary className="cursor-pointer font-medium">{t('copiedTitle')}</summary>
          <p className="text-muted-foreground my-1.5">{t('copiedHint')}</p>
          <div className="max-h-56 overflow-auto rounded-md border">
            <table className="w-full text-left">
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
          {d.failedRecords?.length ? <p className="text-destructive mt-1">{t('failedRecords')}</p> : null}
        </details>
      ) : null}
    </div>
  );

  const progress = (d: DomainView) => {
    const rootDomain = d.kind === 'root';
    const labels = (rootDomain ? (['nameservers', 'live'] as const) : (['records', 'live'] as const)).map((s) => t(`steps.${s}`));
    // Once the DNS is right there is nothing left to do: the certificate is our job.
    const securing = d.waiting === 'certificate';
    return (
      <Steps labels={labels} current={securing ? 1 : 0}>
        {securing ? (
          <p className="text-muted-foreground text-xs">{t('securing')}</p>
        ) : (
          <>
            {rootDomain ? nameservers(d) : records(d)}
            <DnsHelp domain={d} />
            {waitingText(d) ? (
              <p className="rounded-md bg-amber-500/10 p-2 text-xs text-amber-700 dark:text-amber-300">
                {waitingText(d)}
                {d.checkedAt ? ` ${t('checkedAt', { time: new Date(d.checkedAt).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' }) })}` : ''}
              </p>
            ) : null}
          </>
        )}
        <Button size="sm" variant="outline" disabled={locked} onClick={() => void check(d)}>
          {busy === d.id ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}
          {t('check')}
        </Button>
      </Steps>
    );
  };

  /** The forms put on a live domain, and how to add one. */
  const onDomain = (d: DomainView) => {
    const forms = state.addresses.filter((a) => a.domainId === d.id);
    return (
      <div className="space-y-1 text-xs">
        {forms.map((a) => (
          <p key={a.formId} className="flex flex-wrap items-center gap-2">
            <a className="text-primary break-all underline" href={`https://${d.hostname}${a.path}`} target="_blank" rel="noopener">{d.hostname}{a.path}</a>
            <Link className="text-muted-foreground" href={`/forms/${a.formId}`}>{a.formName}</Link>
          </p>
        ))}
        <p className="text-muted-foreground">{t('addFormHint')}</p>
      </div>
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
      ) : (
        onDomain(d)
      )}
    </div>
  );

  return (
    <section className="animate-in fade-in-50 max-w-2xl duration-200">
      {head}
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
    </section>
  );
}
