'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useFormatter, useTranslations } from 'next-intl';
import { AlertCircle, CheckCheck, Copy, Eye, Loader2, MousePointerClick, Send, UserMinus, Users } from 'lucide-react';

import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { CampaignPeople } from '@/components/campaigns/campaign-people';
import { InfoHint } from '@/components/ui/info-hint';
import { SmsCreditsBar } from '@/components/campaigns/sms-credits-bar';
import { Button, buttonVariants } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useCan } from '@/hooks/use-can';
import { CAMPAIGN_STATUS_CLASS, CAMPAIGN_STATUS_KEY } from '@/components/campaigns/campaign-status';
import type { CampaignDetail } from '@/lib/campaigns/queries';
import { skipKey } from '@/lib/campaigns/failures';
import { HeaderBack } from '@/components/layout/header-back';

function Stat({ label, value, total, hint, icon, color }: { label: string; value: number; total?: number; hint?: string; icon: React.ReactNode; color: string }) {
  const pct = total ? Math.round((value / total) * 100) : 0;
  return (
    <div className="border-border bg-card rounded-xl border p-4">
      <div className="flex items-center justify-between">
        <div className={`flex h-8 w-8 items-center justify-center rounded-lg ${color}`}>{icon}</div>
        <span className="text-muted-foreground text-xs">{pct}%</span>
      </div>
      <p className="text-foreground mt-3 text-2xl font-bold tabular-nums">{value.toLocaleString()}</p>
      <p className="text-muted-foreground flex items-center gap-1 text-xs">
        {label}
        {hint ? <InfoHint text={hint} /> : null}
      </p>
    </div>
  );
}

/** Decreasing-width bars, the same funnel the WhatsApp broadcast page draws. */
function Funnel({ title, steps }: { title: string; steps: { label: string; value: number; color: string }[] }) {
  const max = Math.max(...steps.map((x) => x.value), 1);
  return (
    <div className="border-border bg-card rounded-xl border p-4">
      <h3 className="text-foreground mb-4 text-sm font-medium">{title}</h3>
      <div className="space-y-2">
        {steps.map((step) => (
          <div key={step.label} className="flex items-center gap-3">
            <span className="text-muted-foreground w-20 shrink-0 text-xs">{step.label}</span>
            <div className="bg-muted relative h-7 flex-1 rounded-full">
              <div className={`h-7 rounded-full ${step.color} transition-[width] duration-500`} style={{ width: `${Math.max(5, Math.round((step.value / max) * 100))}%` }} />
              <span className="text-foreground absolute inset-0 flex items-center px-3 text-xs font-medium">
                {step.value.toLocaleString()}
                <span className="text-muted-foreground/80 ml-2">({steps[0].value > 0 ? Math.round((step.value / steps[0].value) * 100) : 0}%)</span>
              </span>
            </div>
          </div>
        ))}
      </div>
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

  const back = <HeaderBack href="/broadcasts" label={t('back')} />;
  if (failed && !campaign) return <div>{back}<p className="text-sm text-red-500">{t('loadFailed')}</p></div>;
  if (!campaign) return <>{back}<Loader2 className="text-muted-foreground size-5 animate-spin" /></>;

  const { recipients, events, skipped, links } = campaign.stats;
  const total = campaign.total_recipients;
  const sentCount = (recipients.sent ?? 0) + (recipients.delivered ?? 0);
  // Someone who opened or clicked got it, even when no delivery report came.
  const delivered = Math.max(events.delivered ?? 0, events.open ?? 0, events.click ?? 0);
  const failedCount = (recipients.failed ?? 0) + (events.failed ?? 0);
  const autoClicks = events.click_auto ?? 0;
  const sms = campaign.channel === 'sms';
  // A text can only be clicked when it carries a link.
  const clickable = !sms || links.length > 0;
  const clickedHint = autoClicks ? `${t('hintClicked')} ${t('automaticClicks', { count: autoClicks })}` : t('hintClicked');

  return (
    <div className="space-y-6">
      <div className="space-y-3">
        <div className="flex items-center gap-4">
          {back}
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="text-foreground text-2xl font-bold">{campaign.name}</h1>
              <InfoHint text={sms ? t('smsUnsubscribeNote') : t('unsubscribeNote')} />
              <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium ${CAMPAIGN_STATUS_CLASS[campaign.status]}`}>{t(CAMPAIGN_STATUS_KEY[campaign.status])}</span>
            </div>
            <p className="text-muted-foreground mt-1 text-sm">
              {[sms ? null : campaign.subject, campaign.started_at ? format.dateTime(new Date(campaign.started_at), { dateStyle: 'medium', timeStyle: 'short' }) : null].filter(Boolean).join(' - ')}
            </p>
          </div>
          <Link href={`/broadcasts/${sms ? 'sms' : 'email'}/new?from=${id}`} className={buttonVariants({ variant: 'outline', size: 'sm' })}>
            <Copy className="size-4" /> {t('duplicate')}
          </Link>
        </div>
        {campaign.status === 'scheduled' && campaign.scheduled_at ? (
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-sm text-blue-500">{t('scheduledFor', { when: format.dateTime(new Date(campaign.scheduled_at), { dateStyle: 'medium', timeStyle: 'short' }) })}</p>
            {canSend ? <Button variant="outline" size="sm" onClick={() => setConfirmCancel(true)}>{t('cancelSchedule')}</Button> : null}
          </div>
        ) : null}
        {campaign.status === 'sending' ? (
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-sm text-yellow-600">{t('sendingNote')}</p>
            {canSend ? <Button variant="outline" size="sm" onClick={() => setConfirmCancel(true)}>{t('cancelCampaign')}</Button> : null}
          </div>
        ) : null}
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <Stat label={t('statRecipients')} value={total} total={total} hint={t('hintRecipients')} icon={<Users className="size-4" />} color="bg-muted text-muted-foreground" />
        <Stat label={t('statSent')} value={sentCount} total={total} hint={sms ? t('hintSentSms') : t('hintSentEmail')} icon={<Send className="size-4" />} color="bg-primary/10 text-primary" />
        <Stat label={t('statDelivered')} value={delivered} total={sentCount || undefined} hint={sms ? t('smsDeliveredHint') : t('hintDelivered')} icon={<CheckCheck className="size-4" />} color="bg-teal-500/10 text-teal-400" />
        {sms ? null : <Stat label={t('statOpened')} value={events.open ?? 0} total={sentCount || undefined} hint={t('opensApproximate')} icon={<Eye className="size-4" />} color="bg-blue-500/10 text-blue-400" />}
        {clickable ? <Stat label={t('statClicked')} value={events.click ?? 0} total={sentCount || undefined} hint={clickedHint} icon={<MousePointerClick className="size-4" />} color="bg-indigo-500/10 text-indigo-400" /> : null}
        <Stat label={t('statUnsubscribed')} value={events.unsubscribe ?? 0} total={sentCount || undefined} hint={t('hintUnsubscribed')} icon={<UserMinus className="size-4" />} color="bg-amber-500/10 text-amber-500" />
        {sms ? null : <Stat label={t('statBounced')} value={(events.bounce ?? 0) + (events.complaint ?? 0)} total={sentCount || undefined} hint={t('hintBounced')} icon={<AlertCircle className="size-4" />} color="bg-orange-500/10 text-orange-500" />}
        <Stat label={t('statFailed')} value={failedCount} total={total} hint={t('hintFailed')} icon={<AlertCircle className="size-4" />} color="bg-red-500/10 text-red-400" />
      </div>

      {campaign.status !== 'draft' && campaign.status !== 'scheduled' ? (
        <Funnel
          title={t('funnelTitle')}
          steps={[
            { label: t('statSent'), value: sentCount, color: 'bg-primary' },
            { label: t('statDelivered'), value: delivered, color: 'bg-teal-500' },
            ...(sms ? [] : [{ label: t('statOpened'), value: events.open ?? 0, color: 'bg-blue-500' }]),
            ...(clickable ? [{ label: t('statClicked'), value: events.click ?? 0, color: 'bg-indigo-500' }] : []),
          ]}
        />
      ) : null}

      {Object.keys(skipped).length > 0 ? (
        <section className="border-border bg-card rounded-xl border p-4">
          <h2 className="text-sm font-medium">{t('skippedTitle', { count: recipients.skipped ?? 0 })}</h2>
          <ul className="text-muted-foreground mt-2 space-y-1 text-sm">
            {Object.entries(skipped).map(([reason, n]) => (
              <li key={reason} className="flex justify-between"><span>{t(skipKey(reason, sms))}</span><span className="tabular-nums">{n}</span></li>
            ))}
          </ul>
        </section>
      ) : null}

      {sms && links.length === 0 ? null : <section className="border-border bg-card rounded-xl border p-4">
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
        <CampaignPeople id={id} sms={sms} live={live} reasonLabel={(reason) => t(skipKey(reason, sms))} />
      ) : null}

      {sms && (skipped.no_credits ?? 0) > 0 ? <SmsCreditsBar /> : null}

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
