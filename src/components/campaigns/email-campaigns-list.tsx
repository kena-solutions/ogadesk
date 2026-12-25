'use client';

import { useEffect, useState } from 'react';
import { useFormatter, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { Loader2, Mail, MessageSquare, Plus } from 'lucide-react';
import { toast } from 'sonner';

import { CAMPAIGN_STATUS_CLASS, CAMPAIGN_STATUS_KEY } from '@/components/campaigns/campaign-status';
import { SmsCreditsBar } from '@/components/campaigns/sms-credits-bar';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useCan } from '@/hooks/use-can';
import type { CampaignSummary } from '@/lib/campaigns/queries';

/** The email campaigns of the workspace, newest first. Refreshes by itself while one is sending. */
export function EmailCampaignsList({ channel = 'email' }: { channel?: 'email' | 'sms' }) {
  const sms = channel === 'sms';
  const t = useTranslations('EmailCampaigns');
  const format = useFormatter();
  const router = useRouter();
  const canSend = useCan('send-messages');
  const [campaigns, setCampaigns] = useState<CampaignSummary[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const r = await fetch(`/api/campaigns?channel=${channel}`, { cache: 'no-store' });
        if (!r.ok) throw new Error(String(r.status));
        const d = (await r.json()) as { campaigns: CampaignSummary[] };
        if (!cancelled) setCampaigns(d.campaigns);
      } catch {
        if (!cancelled) {
          setCampaigns((c) => c ?? []);
          toast.error(t('loadFailed'));
        }
      }
    }
    void load();
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void load();
    }, 10_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [t, channel]);

  if (!campaigns) return <Loader2 className="text-muted-foreground size-5 animate-spin" />;

  const start = (
    <Button disabled={!canSend} onClick={() => router.push(`/broadcasts/${channel}/new`)}>
      <Plus className="size-4" /> {sms ? t('smsNewCampaign') : t('newCampaign')}
    </Button>
  );

  return (
    <div className="space-y-4">
      {sms ? <SmsCreditsBar /> : null}
      <div className="flex justify-end">{campaigns.length > 0 ? start : null}</div>
      {campaigns.length === 0 ? (
        <div className="border-border bg-card flex h-64 flex-col items-center justify-center rounded-xl border">
          {sms ? <MessageSquare className="text-muted-foreground mb-3 size-10" /> : <Mail className="text-muted-foreground mb-3 size-10" />}
          <p className="text-sm font-medium">{sms ? t('smsEmptyTitle') : t('emptyTitle')}</p>
          <p className="text-muted-foreground mt-1 text-xs">{sms ? t('smsEmptyHint') : t('emptyHint')}</p>
          <div className="mt-4">{start}</div>
        </div>
      ) : (
        <div className="border-border bg-card overflow-x-auto rounded-xl border">
          <Table>
            <TableHeader>
              <TableRow className="border-border hover:bg-transparent">
                <TableHead>{t('colName')}</TableHead>
                {sms ? null : <TableHead className="hidden md:table-cell">{t('colSubject')}</TableHead>}
                <TableHead className="hidden text-right sm:table-cell">{t('colRecipients')}</TableHead>
                <TableHead>{t('colStatus')}</TableHead>
                <TableHead className="hidden sm:table-cell">{t('colDate')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {campaigns.map((c) => (
                <TableRow key={c.id} className="border-border hover:bg-muted/50 cursor-pointer" onClick={() => router.push(`/broadcasts/${channel}/${c.id}`)}>
                  <TableCell className="font-medium">{c.name}</TableCell>
                  {sms ? null : <TableCell className="text-muted-foreground hidden max-w-xs truncate md:table-cell">{c.subject}</TableCell>}
                  <TableCell className="text-muted-foreground hidden text-right tabular-nums sm:table-cell">{c.total_recipients}</TableCell>
                  <TableCell>
                    <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium ${CAMPAIGN_STATUS_CLASS[c.status]}`}>{t(CAMPAIGN_STATUS_KEY[c.status])}</span>
                  </TableCell>
                  <TableCell className="text-muted-foreground hidden sm:table-cell">{format.dateTime(new Date(c.created_at), { dateStyle: 'medium' })}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}
