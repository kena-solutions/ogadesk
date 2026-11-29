'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { Loader2, Plug, Unplug } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import { CopyBlock } from './connect-instructions';

interface ConnectedApp { id: string; name: string; person: string; mine: boolean; access: number; connected_at: string; last_used_at: string | null }

const CLIENTS = ['claude', 'chatgpt', 'cursor', 'claudeCode'] as const;
type Client = (typeof CLIENTS)[number];

const fmt = (iso: string) => new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });

/** "Connect your AI": paste one URL into Claude / ChatGPT / Cursor, sign in, approve. No key to copy. */
export function ConnectAiCard({ mcpIncluded }: { mcpIncluded: boolean }) {
  const t = useTranslations('Settings.connectAi');
  const [client, setClient] = useState<Client>('claude');
  const [apps, setApps] = useState<ConnectedApp[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const url = `${origin}/api/mcp`;

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/account/connected-apps', { cache: 'no-store' });
      if (res.ok) setApps(((await res.json()) as { apps: ConnectedApp[] }).apps);
      else setApps([]);
    } catch {
      setApps([]);
    }
  }, []);
  useEffect(() => { const id = setTimeout(() => void load(), 0); return () => clearTimeout(id); }, [load]);

  async function disconnect(a: ConnectedApp) {
    setBusy(a.id);
    try {
      const res = await fetch(`/api/account/connected-apps/${a.id}`, { method: 'DELETE' });
      if (!res.ok) { toast.error(((await res.json().catch(() => null)) as { error?: string } | null)?.error || t('failed')); return; }
      toast.success(t('disconnected', { name: a.name }));
      setApps((p) => (p ?? []).filter((x) => x.id !== a.id));
    } catch {
      toast.error(t('failed'));
    } finally {
      setBusy(null);
    }
  }

  const cursorJson = JSON.stringify({ mcpServers: { ogadesk: { url } } }, null, 2);
  const claudeCode = `claude mcp add --transport http ogadesk ${url}`;

  return (
    <Card>
      <CardContent className="space-y-4 p-5">
        <div className="flex items-start gap-3">
          <span className="bg-primary/10 text-primary flex size-9 shrink-0 items-center justify-center rounded-lg"><Plug className="size-4" /></span>
          <div>
            <h3 className="text-sm font-semibold">{t('title')}</h3>
            <p className="text-muted-foreground mt-0.5 text-sm">{t('description')}</p>
          </div>
        </div>

        {!mcpIncluded && (
          <p className="rounded-lg border border-amber-300/60 bg-amber-50 p-3 text-sm dark:bg-amber-950/20">
            {t('upgradeNote')} <Link href="/settings?tab=billing" className="text-primary font-medium underline underline-offset-2">{t('upgrade')}</Link>
          </p>
        )}

        <CopyBlock label={t('urlLabel')} value={url} />

        <div role="tablist" aria-label={t('clients')} className="flex flex-wrap gap-1.5">
          {CLIENTS.map((c) => (
            <button key={c} role="tab" type="button" aria-selected={client === c} onClick={() => setClient(c)}
              className={cn('rounded-full border px-3 py-1 text-xs font-medium transition-colors', client === c ? 'bg-primary text-primary-foreground border-primary' : 'hover:bg-muted')}>
              {t(`client.${c}`)}
            </button>
          ))}
        </div>
        <div className="space-y-2">
          <p className="text-sm">{t(`steps.${client}`)}</p>
          {client === 'cursor' && <CopyBlock label={t('jsonLabel')} value={cursorJson} />}
          {client === 'claudeCode' && <CopyBlock label={t('commandLabel')} value={claudeCode} />}
          <p className="text-muted-foreground text-xs">{t('signInNote')}</p>
        </div>

        <div className="border-t pt-4">
          <h4 className="text-sm font-medium">{t('connectedTitle')}</h4>
          {apps === null ? (
            <div className="flex justify-center py-4"><Loader2 className="text-primary size-4 animate-spin" /></div>
          ) : apps.length === 0 ? (
            <p className="text-muted-foreground mt-1 text-sm">{t('none')}</p>
          ) : (
            <ul className="mt-2 divide-y rounded-lg border">
              {apps.map((a) => (
                <li key={a.id} className="flex items-center gap-3 p-3">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{a.name}{a.mine ? '' : ` · ${a.person}`}</p>
                    <p className="text-muted-foreground text-xs">{t('meta', { access: a.access, date: fmt(a.connected_at) })} · {a.last_used_at ? t('lastUsed', { date: fmt(a.last_used_at) }) : t('neverUsed')}</p>
                  </div>
                  <Button variant="outline" size="sm" disabled={busy === a.id} onClick={() => void disconnect(a)}>
                    {busy === a.id ? <Loader2 className="size-3.5 animate-spin" /> : <Unplug className="size-3.5" />}{t('disconnect')}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
