'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { Card, CardContent } from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import { useAuth } from '@/hooks/use-auth';
import { isFeatureEnabled } from '@/lib/features/use-cases';
import { wants, type NotificationPrefs, type NotifyChannel, type NotifyEvent } from '@/lib/notifications/prefs';

/** Your profile > notifications: for each alert, whether it reaches you in the app and by email. Everything starts on. */
export function NotificationPrefsCard({ className }: { className?: string }) {
  const t = useTranslations('Settings.notificationPrefs');
  const { useCases, channels } = useAuth();
  const [prefs, setPrefs] = useState<NotificationPrefs | null>(null);

  useEffect(() => {
    let cancelled = false;
    void fetch('/api/account/notification-prefs', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { prefs?: NotificationPrefs } | null) => {
        if (!cancelled && d) setPrefs(d.prefs ?? {});
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  if (prefs === null || !isFeatureEnabled('card.notificationPrefs', useCases)) return null;

  const events: NotifyEvent[] = [
    ...(isFeatureEnabled('nav.aiAgents', useCases) ? (['ai_handoff'] as const) : []),
    ...(isFeatureEnabled('action.customerPromises', useCases) ? (['customer_promise_due'] as const) : []),
    ...(isFeatureEnabled('email.performanceReport', useCases) ? (['performance_report'] as const) : []),
    ...(isFeatureEnabled('form.liveChat', useCases, channels) ? (['chat_unseen'] as const) : []),
  ];

  async function change(event: NotifyEvent, channel: NotifyChannel, value: boolean) {
    const before = prefs;
    const next: NotificationPrefs = { ...prefs, [event]: { ...prefs?.[event], [channel]: value } };
    setPrefs(next);
    try {
      const res = await fetch('/api/account/notification-prefs', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prefs: next }) });
      if (!res.ok) throw new Error('save failed');
      toast.success(t('saved'));
    } catch {
      setPrefs(before);
      toast.error(t('error'));
    }
  }

  return (
    <Card className={className}>
      <CardContent className="space-y-3 p-4">
        <div>
          <p className="text-foreground text-sm font-medium">{t('title')}</p>
          <p className="text-muted-foreground mt-0.5 text-xs">{t('hint')}</p>
        </div>
        <div className="divide-border divide-y">
          {events.map((event) => (
            <div key={event} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
              <p className="text-foreground text-sm">{t(`ev.${event}`)}</p>
              <div className="flex items-center gap-4">
                {(event === 'performance_report' || event === 'chat_unseen' ? (['email'] as const) : (['inapp', 'email'] as const)).map((channel) => (
                  <label key={channel} className="text-muted-foreground flex items-center gap-2 text-xs">
                    <Switch checked={wants(prefs, event, channel)} onCheckedChange={(v) => void change(event, channel, Boolean(v))} aria-label={`${t(`ev.${event}`)}: ${t(channel)}`} />
                    {t(channel)}
                  </label>
                ))}
              </div>
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}
