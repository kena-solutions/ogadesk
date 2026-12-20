'use client';

import { useCallback, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Loader2, Repeat } from 'lucide-react';
import { toast } from 'sonner';

import { useRuleSentence, useSendTime } from '@/components/broadcasts/rule-sentence';
import { ScheduleActions } from '@/components/broadcasts/row-actions';
import { scheduleRequest, useScheduleError } from '@/components/broadcasts/schedule-api';
import { Switch } from '@/components/ui/switch';
import { useAuth } from '@/hooks/use-auth';
import { useCan } from '@/hooks/use-can';
import type { ScheduleRow } from '@/lib/broadcasts/scheduler';
import { createClient } from '@/lib/supabase/client';
import { cn } from '@/lib/utils';

export function RepeatList() {
  const t = useTranslations('Broadcasts.schedule');
  const { accountTimezone } = useAuth();
  const canSend = useCan('send-messages');
  const showError = useScheduleError();
  const sentence = useRuleSentence();
  const sendTime = useSendTime(accountTimezone);
  const [rows, setRows] = useState<ScheduleRow[] | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    const db = createClient();
    const { data } = await db.from('broadcast_schedules').select('*').order('created_at', { ascending: false });
    const list = (data ?? []) as ScheduleRow[];
    const ids = list.map((s) => s.date_field_id).filter((x): x is string => !!x);
    if (ids.length) {
      const { data: f } = await db.from('custom_fields').select('id, field_name').in('id', ids);
      setFields(Object.fromEntries((f ?? []).map((x) => [x.id, x.field_name])));
    }
    setRows(list);
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  async function toggle(s: ScheduleRow, on: boolean) {
    try {
      await scheduleRequest(`/api/broadcasts/repeats/${s.id}`, 'PATCH', { action: on ? 'resume' : 'pause' });
      toast.success(t(on ? 'toastResumed' : 'toastPaused'));
    } catch (err) {
      showError(err);
    }
    await load();
  }

  if (!rows) {
    return (
      <div className="flex h-40 items-center justify-center">
        <Loader2 className="h-5 w-5 animate-spin text-primary" />
      </div>
    );
  }
  if (rows.length === 0) {
    return (
      <div className="flex h-40 flex-col items-center justify-center gap-2 rounded-xl border border-border bg-card">
        <Repeat className="h-7 w-7 text-muted-foreground" />
        <p className="text-sm text-muted-foreground">{t('emptyRepeating')}</p>
      </div>
    );
  }

  return (
    <ul className="divide-y divide-border rounded-xl border border-border bg-card">
      {rows.map((s) => (
        <li key={s.id} className="flex items-center gap-3 px-4 py-3">
          <Switch
            checked={s.status === 'active'}
            disabled={!canSend || s.status === 'ended'}
            onCheckedChange={(on) => toggle(s, on)}
            aria-label={t(s.status === 'active' ? 'pause' : 'resume')}
          />
          <div className={cn('min-w-0 flex-1', s.status !== 'active' && 'opacity-60')}>
            <p className="truncate text-sm font-medium text-foreground">{s.name}</p>
            <p className="truncate text-xs text-muted-foreground">
              {sentence({ frequency: s.frequency, weekdays: s.weekdays, monthDay: s.month_day, time: s.send_time, daysBefore: s.days_before, fieldName: s.date_field_id ? fields[s.date_field_id] : undefined })}
            </p>
          </div>
          <p className="hidden shrink-0 text-xs text-muted-foreground sm:block">
            {s.status === 'paused' ? t('paused') : s.status === 'ended' || !s.next_run_at ? t('ended') : t('nextRun', { date: sendTime(s.next_run_at) })}
          </p>
          {canSend && <ScheduleActions kind="repeat" id={s.id} name={s.name} onDone={load} canSkip={s.status === 'active'} />}
        </li>
      ))}
    </ul>
  );
}
