'use client';

import { formatDistanceToNow } from 'date-fns';
import { useLocale, useTranslations } from 'next-intl';
import { CalendarClock } from 'lucide-react';

import { useSendTime } from '@/components/broadcasts/rule-sentence';
import { ScheduleActions } from '@/components/broadcasts/row-actions';
import { useAuth } from '@/hooks/use-auth';
import { useCan } from '@/hooks/use-can';
import { getDateLocale } from '@/i18n/date-locale';

/** What a broadcast that has not gone out yet shows instead of its (empty) results. */
export function ScheduledCard({ id, name, scheduledAt, onDone }: { id: string; name: string; scheduledAt: string; onDone: () => void }) {
  const t = useTranslations('Broadcasts.schedule');
  const { accountTimezone } = useAuth();
  const canSend = useCan('send-messages');
  const sendTime = useSendTime(accountTimezone);
  const locale = getDateLocale(useLocale());

  return (
    <div className="flex items-center gap-4 rounded-xl border border-border bg-card p-5">
      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-blue-500/10 text-blue-400">
        <CalendarClock className="h-5 w-5" />
      </div>
      <div className="min-w-0 flex-1">
        <p className="font-medium text-foreground">{t('sendsIn', { relative: formatDistanceToNow(new Date(scheduledAt), { addSuffix: true, locale }) })}</p>
        <p className="text-sm text-muted-foreground">
          {sendTime(scheduledAt)} · {accountTimezone.replace(/_/g, ' ')}
        </p>
      </div>
      {canSend && (
        <ScheduleActions
          kind="later"
          id={id}
          name={name}
          onDone={onDone}
        />
      )}
    </div>
  );
}
