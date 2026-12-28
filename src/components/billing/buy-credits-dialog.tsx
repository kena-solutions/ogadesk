'use client';

import { useEffect, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { Loader2 } from 'lucide-react';

import { TransferDetails, type TransferInstructions } from '@/components/billing/payment-step';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { formatPlanPrice } from '@/lib/billing/format';
import type { CreditMethod, CreditPack } from '@/lib/channels/email/credits';
import { currentReturnPath } from '@/lib/payments/return-to';
import { cn } from '@/lib/utils';

const URLS = {
  sms: { packs: '/api/channels/sms/credits?packs=1', pay: '/api/channels/sms/credits' },
  email: { packs: '/api/account/email-domain/credits', pay: '/api/account/email-domain/credits' },
} as const;

/** Pick a pack of SMS or email credits and pay for it. Prices take a moment to work out, so they load on first open. */
export function BuyCreditsDialog({
  kind, open, onOpenChange, returnTo, onBeforeRedirect,
}: {
  kind: 'sms' | 'email';
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** A path on this site to come back to after paying. */
  returnTo?: string;
  /** Called just before leaving for the payment page, to save what the person was doing. */
  onBeforeRedirect?: () => void;
}) {
  const tSms = useTranslations('EmailCampaigns');
  const tEmail = useTranslations('Settings.emailDomain.credits');
  const tPay = useTranslations('Settings.billing.pay');
  const locale = useLocale();
  const [packs, setPacks] = useState<CreditPack[] | null>(null);
  const [picked, setPicked] = useState(0);
  const [busy, setBusy] = useState<CreditMethod | null>(null);
  const [transfer, setTransfer] = useState<{ reference: string; instructions: TransferInstructions } | null>(null);
  const loaded = packs !== null;

  useEffect(() => {
    if (!open || loaded) return;
    let cancelled = false;
    void fetch(URLS[kind].packs, { cache: 'no-store' })
      .then((r) => (r.ok ? (r.json() as Promise<{ packs: CreditPack[] }>) : null))
      .catch(() => null)
      .then((d) => {
        if (!cancelled) setPacks(d?.packs ?? []);
      });
    return () => {
      cancelled = true;
    };
  }, [open, loaded, kind]);

  const title = kind === 'sms' ? tSms('smsBuy') : tEmail('buy');
  const pack = packs?.[picked] ?? packs?.[0];

  async function pay(method: CreditMethod) {
    if (!pack) return;
    setBusy(method);
    const res = await fetch(URLS[kind].pay, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ credits: pack.credits, method, returnTo: returnTo ?? currentReturnPath() }) }).catch(() => null);
    const body = (await res?.json().catch(() => null)) as { redirectUrl?: string; reference?: string; instructions?: TransferInstructions } | null;
    setBusy(null);
    if (res?.ok && body?.redirectUrl) {
      onBeforeRedirect?.();
      onOpenChange(false);
      return window.location.assign(body.redirectUrl);
    }
    if (res?.ok && body?.instructions && body.reference) return setTransfer({ reference: body.reference, instructions: body.instructions });
    toast.error(tPay('failed'));
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (!next) setTransfer(null);
      }}
    >
      <DialogContent className="sm:max-w-md">
        {transfer ? (
          <TransferDetails reference={transfer.reference} instructions={transfer.instructions} />
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>{title}</DialogTitle>
            </DialogHeader>
            {pack ? (
              <>
                <div role="radiogroup" aria-label={title} className="grid grid-cols-2 gap-2">
                  {packs!.map((p, i) => (
                    <button key={p.credits} type="button" role="radio" aria-checked={p === pack} onClick={() => setPicked(i)} className={cn('rounded-lg border p-3 text-left text-sm', p === pack ? 'border-primary ring-primary ring-1' : 'hover:bg-muted/50')}>
                      <span className="block font-semibold">{kind === 'sms' ? tSms('smsPackCredits', { count: p.credits.toLocaleString(locale) }) : tEmail('emails', { count: p.credits.toLocaleString(locale) })}</span>
                      <span className="text-muted-foreground text-xs">{formatPlanPrice(p.methods[0]!.amount, p.methods[0]!.currency, locale)}</span>
                    </button>
                  ))}
                </div>
                <p className="text-muted-foreground text-xs">{kind === 'sms' ? tSms('smsBuyNote') : tEmail('note')}</p>
                <div className="flex flex-wrap justify-end gap-2">
                  {pack.methods.map((m) => (
                    <Button key={m.method} variant={m.method === 'checkout_link' ? 'default' : 'outline'} disabled={busy !== null} onClick={() => void pay(m.method)}>
                      {busy === m.method ? <Loader2 className="size-4 animate-spin" /> : null}
                      {tPay(`method_${m.method}`)} · {formatPlanPrice(m.amount, m.currency, locale)}
                    </Button>
                  ))}
                </div>
              </>
            ) : packs === null ? (
              <Loader2 className="text-muted-foreground mx-auto size-5 animate-spin" />
            ) : (
              <p className="text-muted-foreground text-sm">{tPay('failed')}</p>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
