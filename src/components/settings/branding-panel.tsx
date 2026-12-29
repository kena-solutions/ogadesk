'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { Loader2 } from 'lucide-react';

import { Card, CardContent } from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import { useAuth } from '@/hooks/use-auth';
import { DomainsCard } from './domains-card';
import { SettingsPanelHead } from './settings-panel-head';

type State = { hidden: boolean; canRemove: boolean };

/** Settings → Workspace → Branding: the one switch for "Powered by OgaDesk". */
export function BrandingPanel() {
  const t = useTranslations('Settings.branding');
  const { canEditSettings } = useAuth();
  const [state, setState] = useState<State | 'failed' | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void fetch('/api/account/branding', { cache: 'no-store' })
      .then((r) => (r.ok ? (r.json() as Promise<State>) : null))
      .catch(() => null)
      .then((s) => !cancelled && setState(s ?? 'failed'));
    return () => {
      cancelled = true;
    };
  }, []);

  async function save(show: boolean) {
    if (!state || state === 'failed') return;
    setSaving(true);
    const r = await fetch('/api/account/branding', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hidden: !show }) }).catch(() => null);
    setSaving(false);
    if (!r?.ok) return void toast.error(t('saveFailed'));
    setState({ ...state, hidden: !show });
    toast.success(t('saved'));
  }

  return (
    <section className="max-w-2xl animate-in fade-in-50 duration-200">
      <SettingsPanelHead title={t('title')} description={t('description')} />
      <Card>
        <CardContent className="space-y-4">
          {!state ? (
            <Loader2 className="text-muted-foreground size-5 animate-spin" />
          ) : state === 'failed' ? (
            <p className="text-destructive text-sm">{t('loadFailed')}</p>
          ) : (
            <>
              <label className="flex items-center gap-3 text-sm font-medium">
                <Switch checked={!state.hidden} disabled={saving || !canEditSettings || !state.canRemove} onCheckedChange={(on) => void save(on)} />
                {t('toggle')}
              </label>
              <p className="bg-muted text-muted-foreground rounded-md px-3 py-2 text-center text-xs">
                {state.hidden ? t('previewHidden') : <>Powered by <span className="text-foreground font-semibold">OgaDesk</span></>}
              </p>
              {!state.canRemove ? (
                <p className="text-muted-foreground text-sm">
                  {t('locked')} <Link href="/settings?tab=billing" className="text-primary underline">{t('upgrade')}</Link>
                </p>
              ) : !canEditSettings ? (
                <p className="text-muted-foreground text-xs">{t('adminOnly')}</p>
              ) : null}
            </>
          )}
        </CardContent>
      </Card>
      <DomainsCard />
    </section>
  );
}
