'use client';

import { useEffect, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { Loader2 } from 'lucide-react';

import { TransferDetails, type TransferInstructions } from '@/components/billing/payment-step';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useAuth } from '@/hooks/use-auth';
import { currentReturnPath } from '@/lib/payments/return-to';
import { formatPlanPrice } from '@/lib/billing/format';
import type { CreditMethod, CreditPack } from '@/lib/channels/email/credits';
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
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh();
  }, []);
  const [packs, setPacks] = useState<CreditPack[] | null>(null);
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState(0);
  const [busy, setBusy] = useState<CreditMethod | null>(null);
  const [transfer, setTransfer] = useState<{ reference: string; instructions: TransferInstructions } | null>(null);

  // The prices take a moment to work out, so they load only when the buy dialog is opened (once).
  function openBuy() {
    setOpen(true);
    if (packs) return;
    void fetch('/api/channels/sms/credits?packs=1', { cache: 'no-store' })
      .then((r) => (r.ok ? (r.json() as Promise<{ packs: CreditPack[] }>) : null))
      .catch(() => null)
      .then((d) => setPacks(d?.packs ?? []));
  }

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
  const credits = { balance: status.balance, free: status.free, claimable: status.claimable, packs: packs ?? [] };
  const pack = credits.packs[picked] ?? credits.packs[0];

  async function pay(method: CreditMethod) {
    if (!pack) return;
    setBusy(method);
    const res = await fetch('/api/channels/sms/credits', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ credits: pack.credits, method, returnTo: returnTo ?? currentReturnPath() }) }).catch(() => null);
    const body = (await res?.json().catch(() => null)) as { redirectUrl?: string; reference?: string; instructions?: TransferInstructions } | null;
    setBusy(null);
    if (res?.ok && body?.redirectUrl) {
      onBeforeRedirect?.();
      setOpen(false);
      return window.location.assign(body.redirectUrl);
    }
    if (res?.ok && body?.instructions && body.reference) return setTransfer({ reference: body.reference, instructions: body.instructions });
    toast.error(tPay('failed'));
  }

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
        <Button variant="outline" size="sm" className="ml-auto" onClick={openBuy}>
          {t('smsBuy')}
        </Button>
      ) : null}

      <Dialog
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) setTransfer(null);
        }}
      >
        <DialogContent className="sm:max-w-md">
          {transfer ? (
            <TransferDetails reference={transfer.reference} instructions={transfer.instructions} />
          ) : pack ? (
            <>
              <DialogHeader>
                <DialogTitle>{t('smsBuy')}</DialogTitle>
              </DialogHeader>
              <div role="radiogroup" aria-label={t('smsBuy')} className="grid grid-cols-2 gap-2">
                {credits.packs.map((p, i) => (
                  <button key={p.credits} type="button" role="radio" aria-checked={p === pack} onClick={() => setPicked(i)} className={cn('rounded-lg border p-3 text-left text-sm', p === pack ? 'border-primary ring-primary ring-1' : 'hover:bg-muted/50')}>
                    <span className="block font-semibold">{t('smsPackCredits', { count: p.credits.toLocaleString(locale) })}</span>
                    <span className="text-muted-foreground text-xs">{formatPlanPrice(p.methods[0]!.amount, p.methods[0]!.currency, locale)}</span>
                  </button>
                ))}
              </div>
              <p className="text-muted-foreground text-xs">{t('smsBuyNote')}</p>
              <div className="flex flex-wrap justify-end gap-2">
                {pack.methods.map((m) => (
                  <Button key={m.method} variant={m.method === 'checkout_link' ? 'default' : 'outline'} disabled={busy !== null} onClick={() => void pay(m.method)}>
                    {busy === m.method ? <Loader2 className="size-4 animate-spin" /> : null}
                    {tPay(`method_${m.method}`)} · {formatPlanPrice(m.amount, m.currency, locale)}
                  </Button>
                ))}
              </div>
            </>
          ) : (
            <>
              <DialogHeader>
                <DialogTitle>{t('smsBuy')}</DialogTitle>
              </DialogHeader>
              {packs === null ? <Loader2 className="text-muted-foreground mx-auto size-5 animate-spin" /> : <p className="text-muted-foreground text-sm">{tPay('failed')}</p>}
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
