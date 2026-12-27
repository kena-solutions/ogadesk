'use client';

import { useCallback, useEffect, useState } from 'react';
import { useFormatter, useTranslations } from 'next-intl';
import { ChevronDown, Download, Filter, Loader2 } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { InfoHint } from '@/components/ui/info-hint';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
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
const STATUS_CLASS: Record<string, string> = {
  pending: 'bg-muted text-muted-foreground border-border',
  sent: 'bg-primary/10 text-primary border-primary/20',
  delivered: 'bg-teal-500/10 text-teal-500 border-teal-500/20',
  failed: 'bg-red-500/10 text-red-500 border-red-500/20',
  skipped: 'bg-amber-500/10 text-amber-500 border-amber-500/20',
};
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
        <section className="border-border bg-card rounded-xl border p-4">
          <h2 className="text-sm font-medium">{t('failuresTitle')}</h2>
          <ul className="text-muted-foreground mt-2 space-y-1 text-sm">
            {breakdown.failures.map((f) => (
              <li key={f.reason} className="flex justify-between gap-4"><span className="min-w-0 truncate">{f.reason}</span><span className="tabular-nums">{f.n}</span></li>
            ))}
          </ul>
        </section>
      ) : null}

      {hasTimeline ? (
        <section className="border-border bg-card rounded-xl border p-4">
          <h2 className="text-sm font-medium">{t('timelineTitle')}</h2>
          <div className="mt-3 flex h-20 items-end gap-px" role="img" aria-label={t('timelineTitle')}>
            {breakdown!.timeline.map((b) => (
              <div key={b.hour} title={`+${b.hour}h · ${b.delivered + b.opened + b.clicked}`} className="bg-primary/70 min-w-0 flex-1 rounded-t-sm" style={{ height: `${Math.round(((b.delivered + b.opened + b.clicked) / peak) * 100)}%`, minHeight: b.delivered + b.opened + b.clicked > 0 ? 2 : 0 }} />
            ))}
          </div>
          <p className="text-muted-foreground mt-1 text-xs">{t('timelineHint')}</p>
        </section>
      ) : null}

      <div className="border-border bg-card rounded-xl border">
        <div className="border-border flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
          <h2 className="text-foreground flex items-center gap-1.5 text-sm font-medium">
            {t('recipientsTitle', { total })}
            {sms ? <InfoHint text={t('peopleUncertainHint')} /> : null}
          </h2>
          <div className="flex items-center gap-2">
            <DropdownMenu>
              <DropdownMenuTrigger render={<Button variant="outline" size="sm" className="text-muted-foreground" />}>
                <Filter className="h-3.5 w-3.5" />
                {status ? t(STATUS_KEY[status as keyof typeof STATUS_KEY]) : t('peopleAll')}
                <ChevronDown className="h-3 w-3" />
              </DropdownMenuTrigger>
              <DropdownMenuContent className="border-border bg-popover">
                <DropdownMenuItem onClick={() => { setLoading(true); setStatus(''); }} className={status === '' ? 'text-primary' : ''}>{t('peopleAll')}</DropdownMenuItem>
                {STATUSES.map((s) => (
                  <DropdownMenuItem key={s} onClick={() => { setLoading(true); setStatus(s); }} className={status === s ? 'text-primary' : ''}>{t(STATUS_KEY[s])}</DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
            <Button variant="outline" size="sm" className="text-muted-foreground" disabled={exporting || total === 0} onClick={() => void download()}>
              {exporting ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4" />} {t('peopleDownload')}
            </Button>
          </div>
        </div>
        {loading ? (
          <div className="flex h-32 items-center justify-center"><Loader2 className="text-muted-foreground size-4 animate-spin" /></div>
        ) : rows.length === 0 ? (
          <div className="flex h-32 items-center justify-center"><p className="text-muted-foreground text-sm">{t('peopleEmpty')}</p></div>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow className="border-border hover:bg-transparent">
                  <TableHead className="text-muted-foreground">{t('peopleName')}</TableHead>
                  <TableHead className="text-muted-foreground">{sms ? t('colPhone') : t('colEmail')}</TableHead>
                  <TableHead className="text-muted-foreground">{t('peopleStatus')}</TableHead>
                  <TableHead className="text-muted-foreground">{t('colSent')}</TableHead>
                  <TableHead className="text-muted-foreground">{t('colDelivered')}</TableHead>
                  <TableHead className="text-muted-foreground">{t('colError')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((p) => {
                  const when = (d: string | null) => (d ? format.dateTime(new Date(d), { dateStyle: 'short', timeStyle: 'medium' }) : '-');
                  const key = STATUS_KEY[p.status as keyof typeof STATUS_KEY];
                  return (
                    <TableRow key={p.id} className="border-border">
                      <TableCell className="text-foreground font-medium">{p.contact?.name || '-'}</TableCell>
                      <TableCell className="text-muted-foreground">{(sms ? p.contact?.phone : p.contact?.email) || '-'}</TableCell>
                      <TableCell>
                        <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium ${STATUS_CLASS[p.status] ?? STATUS_CLASS.pending}`}>{key ? t(key) : p.status}</span>
                      </TableCell>
                      <TableCell className="text-muted-foreground">{when(p.sent_at)}</TableCell>
                      <TableCell className="text-muted-foreground">{when(p.delivered_at)}</TableCell>
                      <TableCell className="max-w-xs truncate text-xs text-red-400">{p.status === 'skipped' && p.skip_reason ? reasonLabel(p.skip_reason) : p.error ?? '-'}</TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
            {rows.length < total ? <Button variant="ghost" size="sm" className="m-2" onClick={() => void more()}>{t('peopleMore', { shown: rows.length, total })}</Button> : null}
          </div>
        )}
      </div>
    </>
  );
}
