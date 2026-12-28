'use client';

import { useEffect, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';

import { BuyCreditsDialog } from '@/components/billing/buy-credits-dialog';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/hooks/use-auth';
import type { CreditPack } from '@/lib/channels/email/credits';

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
  const locale = useLocale();
  const { canEditSettings } = useAuth();
  const [usage, setUsage] = useState<Usage | null>(null);
  const [open, setOpen] = useState(false);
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
  const count = (used: number, max: number | null) => `${used.toLocaleString(locale)}${max === null ? '' : ` / ${max.toLocaleString(locale)}`}`;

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

      <BuyCreditsDialog kind="email" open={open} onOpenChange={setOpen} />
    </div>
  );
}
