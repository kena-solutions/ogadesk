'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { Check, Loader2 } from 'lucide-react';

import { useAuth } from '@/hooks/use-auth';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { ChannelBadge } from '@/components/inbox/channel-badge';
import { CHANNEL_IDS, type ChannelId } from '@/lib/channels/registry';
import { cn } from '@/lib/utils';

/** Your profile > which channels the workspace uses. Owner edits; others read. */
export function ChannelCard({ className }: { className?: string }) {
  const t = useTranslations('Settings.channels');
  const tc = useTranslations('Channels');
  const { isOwner, refreshProfile } = useAuth();
  const [state, setState] = useState<{ saved: ChannelId[]; choices: ChannelId[] } | null>(null);
  const [picked, setPicked] = useState<ChannelId[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void fetch('/api/account/channels', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { pickable: ChannelId[]; visible: ChannelId[] } | null) => {
        if (cancelled || !d) return;
        setState({ saved: d.visible, choices: CHANNEL_IDS.filter((c) => d.pickable.includes(c) || d.visible.includes(c)) });
        setPicked(d.visible);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  if (!state) return null;
  const dirty = picked.length !== state.saved.length || picked.some((p) => !state.saved.includes(p));

  async function save() {
    setSaving(true);
    try {
      const res = await fetch('/api/account/channels', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ channels: picked }) });
      if (!res.ok) {
        const d = (await res.json().catch(() => null)) as { error?: string; channel?: ChannelId } | null;
        if (d?.channel && (d.error === 'connected' || d.error === 'unavailable')) toast.error(t(d.error, { channel: tc(d.channel) }));
        else toast.error(t('error'));
        return;
      }
      setState((s) => (s ? { ...s, saved: picked } : s));
      void refreshProfile();
      toast.success(t('saved'));
    } catch {
      toast.error(t('error'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card className={className}>
      <CardContent className="space-y-4 p-4">
        <div>
          <p className="text-foreground text-sm font-medium">{t('title')}</p>
          <p className="text-muted-foreground mt-0.5 text-xs">{isOwner ? t('hint') : t('ownerOnly')}</p>
        </div>
        <div role="group" aria-label={t('title')} className="grid gap-2 sm:grid-cols-2">
          {state.choices.map((c) => {
            const on = picked.includes(c);
            return (
              <button
                key={c}
                type="button"
                role="checkbox"
                aria-checked={on}
                disabled={!isOwner}
                onClick={() => setPicked((cur) => (cur.includes(c) ? cur.filter((x) => x !== c) : [...cur, c]))}
                className={cn('relative flex items-center gap-2 rounded-lg border bg-card p-3 text-left text-sm font-semibold transition-colors disabled:cursor-default', on ? 'border-primary/60 ring-2 ring-primary/40' : 'border-border enabled:hover:bg-muted/40')}
              >
                <ChannelBadge channel={c} label={tc(c)} size={18} className="ring-0" />
                {tc(c)}
                {on ? <Check className="text-primary absolute top-3 right-2 size-4" aria-hidden /> : null}
              </button>
            );
          })}
        </div>
        {isOwner ? (
          <div className="flex justify-end">
            <Button onClick={() => void save()} disabled={saving || !dirty || picked.length === 0}>
              {saving ? <Loader2 className="size-4 animate-spin" /> : null}
              {t('save')}
            </Button>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
