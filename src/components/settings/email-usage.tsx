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

interface Usage {
  today: number;
  month: number;
  balance: number;
  daily: number | null;
  monthly: number | null;
  packs: CreditPack[];
}

/** One line under the email tabs: what has been sent, and buying extra emails. */
export function EmailUsage() {
  const t = useTranslations('Settings.emailDomain.credits');
  const tPay = useTranslations('Settings.billing.pay');
  const locale = useLocale();
  const { canEditSettings } = useAuth();
  const [usage, setUsage] = useState<Usage | null>(null);
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState(0);
  const [busy, setBusy] = useState<CreditMethod | null>(null);
  const [transfer, setTransfer] = useState<{ reference: string; instructions: TransferInstructions } | null>(null);

  useEffect(() => {
    let cancelled = false;
    void fetch('/api/account/email-domain/credits', { cache: 'no-store' })
      .then((r) => (r.ok ? (r.json() as Promise<Usage>) : null))
      .catch(() => null)
      .then((u) => !cancelled && setUsage(u));
    return () => {
      cancelled = true;
    };
  }, []);

  if (!usage) return null;
  const pack = usage.packs[picked] ?? usage.packs[0];
  const count = (used: number, max: number | null) => `${used.toLocaleString(locale)}${max === null ? '' : ` / ${max.toLocaleString(locale)}`}`;

  async function pay(method: CreditMethod) {
    if (!pack) return;
    setBusy(method);
    const res = await fetch('/api/account/email-domain/credits', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ credits: pack.credits, method, returnTo: currentReturnPath() }) }).catch(() => null);
    const body = (await res?.json().catch(() => null)) as { redirectUrl?: string; reference?: string; instructions?: TransferInstructions } | null;
    setBusy(null);
    if (res?.ok && body?.redirectUrl) {
      setOpen(false);
      return window.location.assign(body.redirectUrl);
    }
    if (res?.ok && body?.instructions && body.reference) return setTransfer({ reference: body.reference, instructions: body.instructions });
    toast.error(tPay('failed'));
  }

  return (
    <div className="text-muted-foreground flex flex-wrap items-center gap-x-4 gap-y-1 border-t pt-3 text-xs">
      <span>{t('today', { count: count(usage.today, usage.daily) })}</span>
      <span>{t('month', { count: count(usage.month, usage.monthly) })}</span>
      {usage.balance > 0 ? <span>{t('balance', { count: usage.balance.toLocaleString(locale) })}</span> : null}
      {canEditSettings && usage.packs.length > 0 ? (
        <Button variant="outline" size="sm" className="ml-auto" onClick={() => setOpen(true)}>
          {t('buy')}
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
                <DialogTitle>{t('buy')}</DialogTitle>
              </DialogHeader>
              <div role="radiogroup" aria-label={t('buy')} className="grid grid-cols-2 gap-2">
                {usage.packs.map((p, i) => (
                  <button key={p.credits} type="button" role="radio" aria-checked={p === pack} onClick={() => setPicked(i)} className={cn('rounded-lg border p-3 text-left text-sm', p === pack ? 'border-primary ring-primary ring-1' : 'hover:bg-muted/50')}>
                    <span className="block font-semibold">{t('emails', { count: p.credits.toLocaleString(locale) })}</span>
                    <span className="text-muted-foreground text-xs">{formatPlanPrice(p.methods[0]!.amount, p.methods[0]!.currency, locale)}</span>
                  </button>
                ))}
              </div>
              <p className="text-muted-foreground text-xs">{t('note')}</p>
              <div className="flex flex-wrap justify-end gap-2">
                {pack.methods.map((m) => (
                  <Button key={m.method} variant={m.method === 'checkout_link' ? 'default' : 'outline'} disabled={busy !== null} onClick={() => void pay(m.method)}>
                    {busy === m.method ? <Loader2 className="size-4 animate-spin" /> : null}
                    {tPay(`method_${m.method}`)} · {formatPlanPrice(m.amount, m.currency, locale)}
                  </Button>
                ))}
              </div>
            </>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
