'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useFormatter, useTranslations } from 'next-intl';
import { ArrowLeft, Loader2 } from 'lucide-react';

import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { CampaignPeople } from '@/components/campaigns/campaign-people';
import { SmsCreditsBar } from '@/components/campaigns/sms-credits-bar';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useCan } from '@/hooks/use-can';
import { CAMPAIGN_STATUS_CLASS, CAMPAIGN_STATUS_KEY } from '@/components/campaigns/campaign-status';
import type { CampaignDetail } from '@/lib/campaigns/queries';

type SkipKey = 'skipCancelled' | 'skipUnsubscribed' | 'skipNoAddress' | 'skipNoNumber' | 'skipBlocked' | 'skipNoCredits' | 'skipCountry' | 'skipInvalidNumber';
const SKIP_KEY: Record<string, SkipKey> = { unsubscribed: 'skipUnsubscribed', no_address: 'skipNoAddress', blocked: 'skipBlocked', no_credits: 'skipNoCredits', country: 'skipCountry', cancelled: 'skipCancelled', invalid_number: 'skipInvalidNumber' };

function Stat({ label, value, total, hint }: { label: string; value: number; total?: number; hint?: string }) {
  const pct = total ? Math.round((value / total) * 100) : null;
  return (
    <div className="bg-card rounded-xl border p-4">
      <p className="text-muted-foreground text-xs">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums">{value.toLocaleString()}</p>
      {pct !== null ? <p className="text-muted-foreground text-xs tabular-nums">{pct}%</p> : null}
      {hint ? <p className="text-muted-foreground mt-1 text-xs">{hint}</p> : null}
    </div>
  );
}

/** One email campaign's results. Updates by itself while it is still sending. */
export function EmailCampaignResults({ id }: { id: string }) {
  const t = useTranslations('EmailCampaigns');
  const format = useFormatter();
  const [campaign, setCampaign] = useState<CampaignDetail | null>(null);
  const [failed, setFailed] = useState(false);
  const canSend = useCan('send-messages');
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [version, setVersion] = useState(0);
  const live = !campaign || campaign.status === 'sending' || campaign.status === 'scheduled';

  useEffect(() => {
    let cancelled = false;
    async function load() {
      const r = await fetch(`/api/campaigns/${id}`, { cache: 'no-store' }).catch(() => null);
      if (cancelled) return;
      if (!r?.ok) return setFailed(true);
      setCampaign(((await r.json()) as { campaign: CampaignDetail }).campaign);
    }
    void load();
    if (!live) return () => void (cancelled = true);
    const timer = setInterval(() => document.visibilityState === 'visible' && void load(), 5_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [id, live, version]);

  async function cancel() {
    setCancelling(true);
    const r = await fetch(`/api/campaigns/${id}/cancel`, { method: 'POST' }).catch(() => null);
    setCancelling(false);
    setConfirmCancel(false);
    if (!r?.ok) return void toast.error(t('cancelFailed'));
    toast.success(t('cancelDone'));
    setVersion((v) => v + 1);
  }

  const back = (
    <Link href="/broadcasts" className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-sm">
      <ArrowLeft className="size-4" /> {t('back')}
    </Link>
  );
  if (failed && !campaign) return <div className="space-y-3">{back}<p className="text-sm text-red-500">{t('loadFailed')}</p></div>;
  if (!campaign) return <Loader2 className="text-muted-foreground size-5 animate-spin" />;

  const { recipients, events, skipped, links } = campaign.stats;
  const total = campaign.total_recipients;
  const sentCount = (recipients.sent ?? 0) + (recipients.delivered ?? 0);
  const delivered = events.delivered ?? 0;
  const failedCount = (recipients.failed ?? 0) + (events.failed ?? 0);
  const autoClicks = events.click_auto ?? 0;
  const sms = campaign.channel === 'sms';

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="space-y-2">
        {back}
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-semibold">{campaign.name}</h1>
          <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium ${CAMPAIGN_STATUS_CLASS[campaign.status]}`}>{t(CAMPAIGN_STATUS_KEY[campaign.status])}</span>
        </div>
        <p className="text-muted-foreground text-sm">
          {sms ? null : campaign.subject}
          {campaign.started_at ? ` · ${format.dateTime(new Date(campaign.started_at), { dateStyle: 'medium', timeStyle: 'short' })}` : ''}
        </p>
        {campaign.status === 'scheduled' && campaign.scheduled_at ? (
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-sm text-blue-500">{t('scheduledFor', { when: format.dateTime(new Date(campaign.scheduled_at), { dateStyle: 'medium', timeStyle: 'short' }) })}</p>
            {canSend ? <Button variant="outline" size="sm" onClick={() => setConfirmCancel(true)}>{t('cancelSchedule')}</Button> : null}
          </div>
        ) : null}
        <Link href={`/broadcasts/${sms ? 'sms' : 'email'}/new?from=${id}`} className="text-muted-foreground hover:text-foreground inline-block text-sm underline">{t('duplicate')}</Link>
        {campaign.status === 'sending' ? (
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-sm text-yellow-600">{t('sendingNote')}</p>
            {canSend ? <Button variant="outline" size="sm" onClick={() => setConfirmCancel(true)}>{t('cancelCampaign')}</Button> : null}
          </div>
        ) : null}
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label={t('statRecipients')} value={total} />
        <Stat label={t('statSent')} value={sentCount} total={total} />
        <Stat label={t('statDelivered')} value={delivered} total={sentCount || undefined} />
        <Stat label={t('statFailed')} value={failedCount} />
        {sms ? null : <Stat label={t('statOpened')} value={events.open ?? 0} total={sentCount || undefined} hint={t('opensApproximate')} />}
        <Stat label={t('statClicked')} value={events.click ?? 0} total={sentCount || undefined} hint={autoClicks ? t('automaticClicks', { count: autoClicks }) : undefined} />
        {sms ? null : <Stat label={t('statBounced')} value={(events.bounce ?? 0) + (events.complaint ?? 0)} />}
        <Stat label={t('statUnsubscribed')} value={events.unsubscribe ?? 0} />
      </div>

      {Object.keys(skipped).length > 0 ? (
        <section className="bg-card rounded-xl border p-4">
          <h2 className="text-sm font-medium">{t('skippedTitle', { count: recipients.skipped ?? 0 })}</h2>
          <ul className="text-muted-foreground mt-2 space-y-1 text-sm">
            {Object.entries(skipped).map(([reason, n]) => (
              <li key={reason} className="flex justify-between"><span>{reason === 'no_address' && sms ? t('skipNoNumber') : SKIP_KEY[reason] ? t(SKIP_KEY[reason]) : t('skipOther')}</span><span className="tabular-nums">{n}</span></li>
            ))}
          </ul>
        </section>
      ) : null}

      {sms && links.length === 0 ? null : <section className="bg-card rounded-xl border p-4">
        <h2 className="text-sm font-medium">{t('linksTitle')}</h2>
        {links.length === 0 ? (
          <p className="text-muted-foreground mt-2 text-sm">{t('noLinks')}</p>
        ) : (
          <ul className="mt-2 space-y-1 text-sm">
            {links.map((l) => (
              <li key={l.url} className="flex justify-between gap-4"><span className="min-w-0 truncate">{l.url}</span><span className="text-muted-foreground tabular-nums">{l.clicks}</span></li>
            ))}
          </ul>
        )}
      </section>}

      {campaign.status !== 'draft' && campaign.status !== 'scheduled' ? (
        <CampaignPeople id={id} sms={sms} live={live} reasonLabel={(reason) => (reason === 'no_address' && sms ? t('skipNoNumber') : SKIP_KEY[reason] ? t(SKIP_KEY[reason]) : t('skipOther'))} />
      ) : null}

      {sms && (skipped.no_credits ?? 0) > 0 ? <SmsCreditsBar /> : null}

      <p className="text-muted-foreground text-xs">{sms ? t('smsUnsubscribeNote') : t('unsubscribeNote')}</p>

      <Dialog open={confirmCancel} onOpenChange={(o) => !cancelling && setConfirmCancel(o)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t('cancelTitle')}</DialogTitle>
            <DialogDescription>{t('cancelBody')}</DialogDescription>
          </DialogHeader>
          <div className="flex justify-end gap-2">
            <Button variant="outline" disabled={cancelling} onClick={() => setConfirmCancel(false)}>{t('cancelKeep')}</Button>
            <Button variant="destructive" disabled={cancelling} onClick={() => void cancel()}>{t('cancelConfirm')}</Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
