'use client';

import { useEffect, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { Loader2 } from 'lucide-react';

import { BuyCreditsDialog } from '@/components/billing/buy-credits-dialog';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/hooks/use-auth';
import { cn } from '@/lib/utils';

/** What GET /api/channels/sms/info returns (the parts this bar uses). */
interface SmsInfo {
  balance: number;
  free: number;
  claimable: number;
}

const LOW_BALANCE = 50;

/** The SMS credit balance with a button to buy more. */
export function SmsCreditsBar({ className, returnTo, onBeforeRedirect }: { className?: string; /** A path on this site to come back to after paying (e.g. the wizard step). */ returnTo?: string; /** Called just before leaving for the payment page, to save what the person was doing. */ onBeforeRedirect?: () => void }) {
  const t = useTranslations('EmailCampaigns');
  const tPay = useTranslations('Settings.billing.pay');
  const locale = useLocale();
  const { canEditSettings, isOwner } = useAuth();
  const [claiming, setClaiming] = useState(false);
  const [status, setStatus] = useState<SmsInfo | null>(null);
  const refresh = () =>
    fetch('/api/channels/sms/info', { cache: 'no-store' })
      .then((r) => (r.ok ? (r.json() as Promise<SmsInfo>) : null))
      .catch(() => null)
      .then(setStatus);
  useEffect(() => {
    void refresh();
  }, []);
  const [open, setOpen] = useState(false);

  async function claim() {
    setClaiming(true);
    const res = await fetch('/api/account/sms', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled: true }) }).catch(() => null);
    const body = (await res?.json().catch(() => null)) as { granted?: number } | null;
    if (res?.ok) {
      toast.success(t('smsClaimed', { count: body?.granted ?? 0 }));
      await refresh();
    } else toast.error(tPay('failed'));
    setClaiming(false);
  }

  if (!status) return null;
  const credits = { balance: status.balance, free: status.free, claimable: status.claimable };

  const empty = credits.balance <= 0;
  const low = credits.balance < LOW_BALANCE;
  return (
    <div className={cn('flex flex-wrap items-center gap-3 rounded-lg border p-3 text-sm', low ? 'border-yellow-500/30 bg-yellow-500/10 text-yellow-700' : 'bg-muted/40', className)}>
      <span>{empty ? t('smsNoCredits') : t('smsBalance', { balance: credits.balance.toLocaleString(locale), free: credits.free.toLocaleString(locale) })}</span>
      {isOwner && (credits.claimable ?? 0) > 0 ? (
        <Button size="sm" disabled={claiming} onClick={() => void claim()}>
          {claiming ? <Loader2 className="size-4 animate-spin" /> : null}
          {t('smsClaim', { count: (credits.claimable ?? 0).toLocaleString(locale) })}
        </Button>
      ) : null}
      {canEditSettings ? (
        <Button variant="outline" size="sm" className="ml-auto" onClick={() => setOpen(true)}>
          {t('smsBuy')}
        </Button>
      ) : null}

      <BuyCreditsDialog kind="sms" open={open} onOpenChange={setOpen} returnTo={returnTo} onBeforeRedirect={onBeforeRedirect} />
    </div>
  );
}
