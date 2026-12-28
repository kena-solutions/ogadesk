'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Loader2 } from 'lucide-react';

import { BroadcastsTable } from '@/components/broadcasts/broadcasts-table';
import { useNewBroadcast } from '@/components/broadcasts/new-broadcast';
import { SmsCreditsBar } from '@/components/campaigns/sms-credits-bar';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/hooks/use-auth';
import { useFeatureGate } from '@/hooks/use-feature-gate';
import { fromBroadcast, fromCampaign, fromSchedule, filtersFromQuery, mergeRows, NO_FILTERS, type BroadcastRow, type RowFilters } from '@/lib/broadcasts/rows';
import type { ScheduleRow } from '@/lib/broadcasts/scheduler';
import type { CampaignSummary } from '@/lib/campaigns/queries';
import { createClient } from '@/lib/supabase/client';
import type { Broadcast } from '@/types';

/** How often to look again while something is sending (or about to start). */
const POLL_INTERVAL_MS = 5_000;

interface Loaded {
  rows: BroadcastRow[];
  fieldNames: Record<string, string>;
}

/** Everything that was sent, is scheduled or repeats, on every channel, in one table. */
export default function BroadcastsPage() {
  const t = useTranslations('Broadcasts.page');
  const { accountId, channels, smsAvailable } = useAuth();
  const gate = useFeatureGate();
  const [data, setData] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadedAt, setLoadedAt] = useState(0);
  const [initial, setInitial] = useState<RowFilters | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const { start, dialog } = useNewBroadcast();

  // Old links (?tab=scheduled, ?channel=sms) become starting filters.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setInitial(filtersFromQuery(new URLSearchParams(window.location.search)));
  }, []);

  const showWhatsApp = channels === null || channels.includes('whatsapp');
  const showEmail = channels !== null && channels.includes('email') && gate('action.emailCampaign');
  const showSms = smsAvailable === true && gate('action.smsCampaign');
  const repeatWhatsApp = showWhatsApp && gate('action.recurringBroadcast');
  const repeatEmail = showEmail && gate('action.recurringEmailCampaign');
  const repeatSms = showSms && gate('action.recurringSmsCampaign');
  const showRepeats = repeatWhatsApp || repeatEmail || repeatSms;

  const load = useCallback(async () => {
    // Wait for the channels answer, so the first load already knows which sources to read.
    if (!accountId || channels === null || smsAvailable === null) return;
    try {
      const db = createClient();
      const campaigns = (channel: 'email' | 'sms') =>
        fetch(`/api/campaigns?channel=${channel}`, { cache: 'no-store' }).then(async (r) => {
          if (r.status === 403) return [] as CampaignSummary[];
          if (!r.ok) throw new Error(String(r.status));
          return ((await r.json()) as { campaigns: CampaignSummary[] }).campaigns;
        });
      // Everything starts at once; SMS only when the workspace has it (known from the channels answer in useAuth).
      const [broadcasts, repeats, email, sms] = await Promise.all([
        showWhatsApp ? Promise.resolve(db.from('broadcasts').select('*').order('created_at', { ascending: false })).then((r) => { if (r.error) throw r.error; return (r.data ?? []) as Broadcast[]; }) : Promise.resolve([] as Broadcast[]),
        showRepeats ? Promise.resolve(db.from('broadcast_schedules').select('*').order('created_at', { ascending: false })).then((r) => (r.data ?? []) as ScheduleRow[]) : Promise.resolve([] as ScheduleRow[]),
        showEmail ? campaigns('email') : Promise.resolve([] as CampaignSummary[]),
        showSms ? campaigns('sms') : Promise.resolve([] as CampaignSummary[]),
      ]);
      const ids = repeats.map((s) => s.date_field_id).filter((x): x is string => !!x);
      let fieldNames: Record<string, string> = {};
      if (ids.length) {
        const { data: f } = await db.from('custom_fields').select('id, field_name').in('id', ids);
        fieldNames = Object.fromEntries((f ?? []).map((x) => [x.id as string, x.field_name as string]));
      }
      setData({
        rows: mergeRows(broadcasts.map(fromBroadcast), email.map((c) => fromCampaign(c, 'email')), sms.map((c) => fromCampaign(c, 'sms')), repeats.map(fromSchedule).filter((r) => ({ whatsapp: repeatWhatsApp, email: repeatEmail, sms: repeatSms })[r.channel])),
        fieldNames,
      });
      setError(null);
      setLoadedAt(Date.now());
    } catch (err) {
      setError(err instanceof Error ? err.message : t('errorLoad'));
    }
  }, [accountId, channels, smsAvailable, showWhatsApp, showEmail, showSms, showRepeats, repeatWhatsApp, repeatEmail, repeatSms, t]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  const anySending = useMemo(
    () => (data?.rows ?? []).some((r) => r.status === 'sending' || (r.status === 'scheduled' && r.type === 'later' && Date.parse(r.date) < loadedAt + 60_000)),
    [data, loadedAt],
  );

  // Look again every few seconds while something is sending; pause while the tab is hidden and refresh when it returns.
  useEffect(() => {
    const stop = () => {
      if (timer.current) clearInterval(timer.current);
      timer.current = null;
    };
    const begin = () => {
      if (!timer.current) timer.current = setInterval(() => void load(), POLL_INTERVAL_MS);
    };
    const onVisibility = () => {
      if (!anySending) return;
      if (document.visibilityState === 'hidden') stop();
      else {
        void load();
        begin();
      }
    };
    if (anySending && document.visibilityState === 'visible') begin();
    else stop();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      stop();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [anySending, load]);

  if (error && !data) {
    return (
      <div className="flex h-64 flex-col items-center justify-center gap-2">
        <p className="text-sm text-red-400">{error}</p>
        <Button variant="outline" onClick={() => window.location.reload()}>
          {t('retry')}
        </Button>
      </div>
    );
  }
  if (!data || !initial) {
    return (
      <div className="flex h-64 items-center justify-center">
        <Loader2 className="text-primary h-6 w-6 animate-spin" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Top indeterminate progress bar, only while something is mid-send. */}
      {anySending && (
        <div role="progressbar" aria-label={t('broadcastInProgress')} className="broadcast-indeterminate bg-muted fixed inset-x-0 top-0 z-40 h-0.5 overflow-hidden">
          <div className="broadcast-indeterminate-bar bg-primary h-0.5" />
          <style jsx>{`
            .broadcast-indeterminate-bar {
              width: 33%;
              transform: translateX(-100%);
              animation: broadcast-slide 1.6s cubic-bezier(0.4, 0, 0.2, 1) infinite;
            }
            @keyframes broadcast-slide {
              0% {
                transform: translateX(-100%);
              }
              100% {
                transform: translateX(400%);
              }
            }
          `}</style>
        </div>
      )}
      <BroadcastsTable
        rows={data.rows}
        initialFilters={initial ?? NO_FILTERS}
        fieldNames={data.fieldNames}
        onChanged={() => void load()}
        onNew={start}
        banner={(f) => (f.channels.length === 1 && f.channels[0] === 'sms' ? <SmsCreditsBar /> : null)}
      />
      {dialog}
    </div>
  );
}
