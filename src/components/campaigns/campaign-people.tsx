'use client';

import { useCallback, useEffect, useState } from 'react';
import { useFormatter, useTranslations } from 'next-intl';
import { Download, Loader2 } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { csvLine } from '@/lib/campaigns/csv';

interface Person {
  id: string;
  status: string;
  skip_reason: string | null;
  error: string | null;
  sent_at: string | null;
  delivered_at: string | null;
  parts: number | null;
  cost_amount: number | null;
  cost_currency: string | null;
  contact: { id: string; name: string | null; email: string | null; phone: string | null } | null;
}

const PAGE = 50;
const STATUS_KEY = { pending: 'pStatusPending', sent: 'pStatusSent', delivered: 'pStatusDelivered', failed: 'pStatusFailed', skipped: 'pStatusSkipped' } as const;
const STATUSES = Object.keys(STATUS_KEY) as (keyof typeof STATUS_KEY)[];

/** Who a campaign went to and what happened to each; why people failed; and the first 48 hours. */
export function CampaignPeople({ id, sms, reasonLabel, live }: { id: string; sms: boolean; reasonLabel: (reason: string) => string; live: boolean }) {
  const t = useTranslations('EmailCampaigns');
  const format = useFormatter();
  const [status, setStatus] = useState('');
  const [rows, setRows] = useState<Person[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [breakdown, setBreakdown] = useState<{ failures: { reason: string; n: number }[]; timeline: { hour: number; delivered: number; opened: number; clicked: number }[] } | null>(null);

  const page = useCallback(
    async (offset: number, limit = PAGE) => {
      const r = await fetch(`/api/campaigns/${id}/recipients?limit=${limit}&offset=${offset}${status ? `&status=${status}` : ''}`, { cache: 'no-store' }).catch(() => null);
      return r?.ok ? ((await r.json()) as { rows: Person[]; total: number }) : null;
    },
    [id, status],
  );

  useEffect(() => {
    let cancelled = false;
    void page(0).then((d) => {
      if (cancelled) return;
      setRows(d?.rows ?? []);
      setTotal(d?.total ?? 0);
      setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [page, live]);

  useEffect(() => {
    let cancelled = false;
    void fetch(`/api/campaigns/${id}/breakdown`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null)
      .then((d) => !cancelled && setBreakdown(d));
    return () => {
      cancelled = true;
    };
  }, [id, live]);

  async function more() {
    const d = await page(rows.length);
    if (d) setRows((prev) => [...prev, ...d.rows]);
  }

  async function download() {
    setExporting(true);
    const lines = [csvLine(['name', 'email', 'phone', 'status', 'reason', 'detail', 'sent_at', 'delivered_at', 'parts', 'cost', 'currency'])];
    for (let offset = 0; offset < 50_000; offset += 1000) {
      const d = await page(offset, 1000);
      if (!d) break;
      for (const p of d.rows) lines.push(csvLine([p.contact?.name, p.contact?.email, p.contact?.phone, p.status, p.skip_reason, p.error, p.sent_at, p.delivered_at, p.parts, p.cost_amount, p.cost_currency]));
      if (d.rows.length < 1000) break;
    }
    const url = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `campaign-${id.slice(0, 8)}${status ? `-${status}` : ''}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    setExporting(false);
  }

  const peak = Math.max(1, ...(breakdown?.timeline ?? []).map((b) => b.delivered + b.opened + b.clicked));
  const hasTimeline = (breakdown?.timeline ?? []).some((b) => b.delivered + b.opened + b.clicked > 0);

  return (
    <>
      {breakdown && breakdown.failures.length > 0 ? (
        <section className="bg-card rounded-xl border p-4">
          <h2 className="text-sm font-medium">{t('failuresTitle')}</h2>
          <ul className="text-muted-foreground mt-2 space-y-1 text-sm">
            {breakdown.failures.map((f) => (
              <li key={f.reason} className="flex justify-between gap-4"><span className="min-w-0 truncate">{f.reason}</span><span className="tabular-nums">{f.n}</span></li>
            ))}
          </ul>
        </section>
      ) : null}

      {hasTimeline ? (
        <section className="bg-card rounded-xl border p-4">
          <h2 className="text-sm font-medium">{t('timelineTitle')}</h2>
          <div className="mt-3 flex h-20 items-end gap-px" role="img" aria-label={t('timelineTitle')}>
            {breakdown!.timeline.map((b) => (
              <div key={b.hour} title={`+${b.hour}h · ${b.delivered + b.opened + b.clicked}`} className="bg-primary/70 min-w-0 flex-1 rounded-t-sm" style={{ height: `${Math.round(((b.delivered + b.opened + b.clicked) / peak) * 100)}%`, minHeight: b.delivered + b.opened + b.clicked > 0 ? 2 : 0 }} />
            ))}
          </div>
          <p className="text-muted-foreground mt-1 text-xs">{t('timelineHint')}</p>
        </section>
      ) : null}

      <section className="bg-card rounded-xl border p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-medium">{t('peopleTitle')}</h2>
          <div className="flex items-center gap-2">
            <select value={status} onChange={(e) => { setLoading(true); setStatus(e.target.value); }} className="bg-background h-8 rounded-md border px-2 text-sm">
              <option value="">{t('peopleAll')}</option>
              {STATUSES.map((s) => <option key={s} value={s}>{t(STATUS_KEY[s])}</option>)}
            </select>
            <Button variant="outline" size="sm" disabled={exporting || total === 0} onClick={() => void download()}>
              {exporting ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4" />} {t('peopleDownload')}
            </Button>
          </div>
        </div>
        {loading ? (
          <Loader2 className="text-muted-foreground mt-3 size-4 animate-spin" />
        ) : rows.length === 0 ? (
          <p className="text-muted-foreground mt-2 text-sm">{t('peopleEmpty')}</p>
        ) : (
          <div className="mt-2 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-muted-foreground text-xs">
                <tr><th className="py-1 pr-3 font-medium">{t('peopleName')}</th><th className="py-1 pr-3 font-medium">{t('peopleStatus')}</th><th className="py-1 font-medium">{t('peopleDetail')}</th></tr>
              </thead>
              <tbody>
                {rows.map((p) => (
                  <tr key={p.id} className="border-t">
                    <td className="py-1.5 pr-3">{p.contact?.name || (sms ? p.contact?.phone : p.contact?.email) || '-'}<span className="text-muted-foreground block text-xs">{sms ? p.contact?.phone : p.contact?.email}</span></td>
                    <td className="py-1.5 pr-3">{STATUS_KEY[p.status as keyof typeof STATUS_KEY] ? t(STATUS_KEY[p.status as keyof typeof STATUS_KEY]) : p.status}</td>
                    <td className="text-muted-foreground py-1.5 text-xs">
                      {p.status === 'skipped' && p.skip_reason ? reasonLabel(p.skip_reason) : p.error ?? (p.delivered_at ? format.dateTime(new Date(p.delivered_at), { dateStyle: 'short', timeStyle: 'short' }) : p.sent_at ? format.dateTime(new Date(p.sent_at), { dateStyle: 'short', timeStyle: 'short' }) : '')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {rows.length < total ? <Button variant="ghost" size="sm" className="mt-2" onClick={() => void more()}>{t('peopleMore', { shown: rows.length, total })}</Button> : null}
            {sms ? <p className="text-muted-foreground mt-2 text-xs">{t('peopleUncertainHint')}</p> : null}
          </div>
        )}
      </section>
    </>
  );
}
