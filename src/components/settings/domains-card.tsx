'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useState } from 'react';
import { ExternalLink, Loader2, RefreshCw, Trash2 } from 'lucide-react';
import { toast } from 'sonner';

import { CopyBox } from '@/components/forms/copy-box';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { useAuth } from '@/hooks/use-auth';
import { useFeatureGate } from '@/hooks/use-feature-gate';
import type { DomainView } from '@/lib/domains/http';
import { FREE_BASE, isRootDomain, ownHostname } from '@/lib/domains/names';

interface State {
  enabled: boolean;
  rootAvailable: boolean;
  domains: DomainView[];
  limit: number | null;
  used: number;
  forms: { id: string; name: string; kind: string }[];
}

const ERRORS = ['unavailable', 'invalid', 'reserved', 'taken', 'not_found', 'not_ready', 'provider', 'plan_limit'] as const;

/** Settings → Branding: the addresses the workspace's forms are served from. */
export function DomainsCard() {
  const featureOn = useFeatureGate();
  return featureOn('settings.domains') ? <Domains /> : null;
}

function Domains() {
  const t = useTranslations('Settings.domains');
  const { canEditSettings } = useAuth();
  const [state, setState] = useState<State | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [name, setName] = useState('');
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

  /** One change, then the list again. Returns whether it worked. */
  async function act(key: string, url: string, method: 'POST' | 'DELETE', body?: object): Promise<boolean> {
    setBusy(key);
    const r = await fetch(url, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).catch(() => null);
    if (!r?.ok) {
      const json = (await r?.json().catch(() => null)) as { error?: string; code?: string } | null;
      const code = ERRORS.find((c) => c === json?.code || c === json?.error);
      toast.error(code ? t(`error.${code}`) : t('error.other'));
    }
    await load();
    setBusy(null);
    return !!r?.ok;
  }

  // Nothing to show until the platform offers domains (and none were added while it did).
  if (!state || (!state.enabled && state.domains.length === 0)) return null;

  const free = state.domains.find((d) => d.kind === 'free');
  const own = state.domains.filter((d) => d.kind !== 'free');
  const full = state.limit !== null && state.used >= state.limit;
  const typed = ownHostname(hostname);
  const root = !!typed && isRootDomain(typed);
  const locked = !canEditSettings || !!busy;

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
          {d.status === 'verifying' || d.status === 'pending' || d.status === 'failed' ? (
            <Button size="sm" variant="outline" disabled={locked} onClick={() => void act(d.id, `/api/account/domains/${d.id}`, 'POST', { action: 'check' })}>
              {busy === d.id ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}
              {t('check')}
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

      {d.status === 'removed' ? <p className="text-muted-foreground text-xs">{t('removedNote')}</p> : null}
      {d.status === 'failed' ? <p className="text-muted-foreground text-xs">{t('failedNote')}</p> : null}

      {d.proof && d.status !== 'failed' ? (
        <div className="space-y-1">
          <p className="text-muted-foreground text-xs">{t('addTxt')}</p>
          <CopyBox value={d.proof.name} />
          <CopyBox value={d.proof.value} />
        </div>
      ) : null}
      {d.cname && d.status !== 'failed' ? (
        <div className="space-y-1">
          <p className="text-muted-foreground text-xs">{t('addCname')}</p>
          <CopyBox value={d.cname.name} />
          <CopyBox value={d.cname.value} />
        </div>
      ) : null}

      {d.records ? (
        <div className="space-y-2">
          <p className="text-sm">{t('reviewTitle')}</p>
          <p className="text-muted-foreground text-xs">{t('reviewHint')}</p>
          <div className="max-h-56 overflow-auto rounded-md border">
            <table className="w-full text-left text-xs">
              <tbody>
                {[...d.records, ...(d.failedRecords ?? [])].map((r, i) => (
                  <tr key={i} className={`border-b last:border-0 ${(d.failedRecords ?? []).includes(r) ? 'text-destructive' : ''}`}>
                    <td className="p-1.5 font-medium">{r.type}</td>
                    <td className="break-all p-1.5">{r.name}</td>
                    <td className="break-all p-1.5">{r.priority !== undefined ? `${r.priority} ` : ''}{r.content}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {d.records.length === 0 ? <p className="text-muted-foreground text-xs">{t('noRecords')}</p> : null}
          {d.failedRecords?.length ? <p className="text-destructive text-xs">{t('failedRecords')}</p> : null}
          <Button size="sm" disabled={locked} onClick={() => void act(d.id, `/api/account/domains/${d.id}`, 'POST', { action: 'confirm' })}>
            {busy === d.id ? <Loader2 className="size-4 animate-spin" /> : null}
            {t('confirm')}
          </Button>
        </div>
      ) : null}

      {d.nameservers?.length && d.status === 'pending' ? (
        <div className="space-y-1">
          <p className="text-muted-foreground text-xs">{t('nameservers')}</p>
          {d.nameservers.map((n) => <CopyBox key={n} value={n} />)}
        </div>
      ) : null}

      {d.status === 'active' && state.forms.length > 0 ? (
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
          <p className="text-sm font-medium">{t('freeTitle')}</p>
          {free ? row(free) : null}
          {state.enabled ? (
            <form
              className="flex flex-wrap items-center gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (name.trim()) void act('free', '/api/account/domains', 'POST', { name }).then((ok) => ok && setName(''));
              }}
            >
              <Input className="max-w-48" value={name} disabled={locked} placeholder={t('namePlaceholder')} aria-label={t('freeTitle')} onChange={(e) => setName(e.target.value.toLowerCase())} maxLength={32} />
              <span className="text-muted-foreground text-sm">.{FREE_BASE}</span>
              <Button type="submit" size="sm" disabled={locked || !name.trim()}>
                {busy === 'free' ? <Loader2 className="size-4 animate-spin" /> : null}
                {free ? t('change') : t('claim')}
              </Button>
            </form>
          ) : null}
        </CardContent>
      </Card>
      <Card>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-sm font-medium">{t('ownTitle')}</p>
            {state.limit !== null ? <span className="text-muted-foreground text-xs">{t('used', { used: state.used, limit: state.limit })}</span> : null}
          </div>
          {own.map(row)}
          {!state.enabled ? null : full ? (
            <p className="text-muted-foreground text-sm">
              {t('limitReached')} <Link href="/settings?tab=billing" className="text-primary underline">{t('upgrade')}</Link>
            </p>
          ) : (
            <form
              className="space-y-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (hostname.trim()) void act('own', '/api/account/domains', 'POST', { hostname }).then((ok) => ok && setHostname(''));
              }}
            >
              <div className="flex flex-wrap gap-2">
                <Input className="max-w-72" value={hostname} disabled={locked} placeholder="forms.yourbusiness.com" aria-label={t('ownTitle')} onChange={(e) => setHostname(e.target.value)} />
                <Button type="submit" size="sm" disabled={locked || !typed || (root && !state.rootAvailable)}>
                  {busy === 'own' ? <Loader2 className="size-4 animate-spin" /> : null}
                  {t('add')}
                </Button>
              </div>
              {root ? <p className="rounded-md bg-amber-500/10 p-2 text-xs text-amber-700 dark:text-amber-300">{state.rootAvailable ? t('rootWarning', { domain: typed }) : t('rootUnavailable')}</p> : <p className="text-muted-foreground text-xs">{t('ownHint')}</p>}
            </form>
          )}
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
