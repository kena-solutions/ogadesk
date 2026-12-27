'use client';

import { useEffect, useState } from 'react';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import { Loader2 } from 'lucide-react';

import { SmsCreditsBar } from '@/components/campaigns/sms-credits-bar';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { formatPlanPrice } from '@/lib/billing/format';

type Days = '7' | '30' | '90';
interface Stats { sent: number; delivered: number; failed: number; skipped: number; credits_paid: number; credits_free: number; campaigns: number }
interface Purchase { id: string; amount: number; currency: string; status: string; provider: string | null; credits: number; createdAt: string }
interface Summary { stats: Stats; purchases: Purchase[] | null }

/** Settings → SMS: the credit balance and how to buy more, simple numbers for the last few weeks, and what was bought. */
export function SmsPanel() {
  const t = useTranslations('Settings.sms');
  const locale = useLocale();
  const format = useFormatter();
  const [days, setDays] = useState<Days>('30');
  const [data, setData] = useState<Summary | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void fetch(`/api/channels/sms/summary?days=${days}`, { cache: 'no-store' })
      .then((r) => (r.ok ? (r.json() as Promise<Summary>) : null))
      .catch(() => null)
      .then((d) => {
        if (cancelled) return;
        setData(d);
        setFailed(!d);
      });
    return () => {
      cancelled = true;
    };
  }, [days]);

  const n = (v: number) => v.toLocaleString(locale);
  const stats = data?.stats;
  const rate = stats && stats.sent > 0 ? Math.round((stats.delivered / stats.sent) * 100) : null;
  const tiles: [string, string][] = stats
    ? [
        [t('sent'), n(stats.sent)],
        [t('delivered'), rate === null ? n(stats.delivered) : `${n(stats.delivered)} (${rate}%)`],
        [t('failed'), n(stats.failed)],
        [t('skipped'), n(stats.skipped)],
        [t('creditsSpent'), n(stats.credits_paid + stats.credits_free)],
        [t('campaigns'), n(stats.campaigns)],
      ]
    : [];

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold">{t('title')}</h2>
        <p className="text-muted-foreground mt-1 text-sm">{t('description')}</p>
      </div>

      <section className="space-y-3">
        <SmsCreditsBar />
        <ul className="text-muted-foreground list-disc space-y-1 pl-5 text-sm">
          {(['how1', 'how2', 'how3', 'how4'] as const).map((k) => (
            <li key={k}>{t(k)}</li>
          ))}
        </ul>
      </section>

      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">{t('statsTitle')}</h3>
          <SegmentedControl<Days>
            value={days}
            onChange={setDays}
            aria-label={t('statsTitle')}
            className="w-auto"
            options={(['7', '30', '90'] as const).map((d) => ({ value: d, label: t('lastDays', { days: d }) }))}
          />
        </div>
        {failed ? <p className="text-muted-foreground text-sm">{t('loadFailed')}</p> : null}
        {!data && !failed ? <Loader2 className="text-muted-foreground size-5 animate-spin" /> : null}
        {stats ? (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {tiles.map(([label, value]) => (
              <div key={label} className="bg-card rounded-xl border p-4">
                <p className="text-muted-foreground text-xs">{label}</p>
                <p className="mt-1 text-xl font-semibold">{value}</p>
              </div>
            ))}
          </div>
        ) : null}
      </section>

      {data?.purchases ? (
        <section className="space-y-3">
          <h3 className="text-sm font-semibold">{t('historyTitle')}</h3>
          {data.purchases.length === 0 ? (
            <p className="text-muted-foreground rounded-xl border border-dashed p-6 text-center text-sm">{t('noPurchases')}</p>
          ) : (
            <div className="rounded-xl border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t('colDate')}</TableHead>
                    <TableHead>{t('colCredits')}</TableHead>
                    <TableHead>{t('colAmount')}</TableHead>
                    <TableHead>{t('colStatus')}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.purchases.map((p) => (
                    <TableRow key={p.id}>
                      <TableCell>{format.dateTime(new Date(p.createdAt), { dateStyle: 'medium', timeStyle: 'short' })}</TableCell>
                      <TableCell>{n(p.credits)}</TableCell>
                      <TableCell>{formatPlanPrice(p.amount, p.currency, locale)}</TableCell>
                      <TableCell>{['succeeded', 'pending', 'failed', 'refunded'].includes(p.status) ? t(`status_${p.status}` as 'status_succeeded') : p.status}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </section>
      ) : null}
    </div>
  );
}
