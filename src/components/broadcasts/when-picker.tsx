'use client';

import { useEffect, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';

import { Button } from '@/components/ui/button';
import { DateTimePicker } from '@/components/ui/date-time-picker';
import { Input } from '@/components/ui/input';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { useRuleSentence, useSendTime } from '@/components/broadcasts/rule-sentence';
import { addDays, upcomingRuns, wallTime, zonedInstant, FREQUENCIES, type Frequency } from '@/lib/broadcasts/schedule';
import { ruleFromWhen, whenProblem, type WhenState } from '@/lib/broadcasts/when';
import { createClient } from '@/lib/supabase/client';
import { cn } from '@/lib/utils';

const SELECT = 'h-9 rounded-md border border-border bg-muted px-2 text-sm text-foreground';

const QUICK = ['quickHour', 'quickTomorrow', 'quickMonday'] as const;

/** Worked out on click, so "in 1 hour" counts from then. */
function quickPick(key: (typeof QUICK)[number], timeZone: string): { date: string; time: string } {
  if (key === 'quickHour') {
    const [date, time] = wallTime(new Date(Date.now() + 60 * 60_000), timeZone).split('T');
    return { date, time };
  }
  const today = wallTime(new Date(), timeZone).slice(0, 10);
  const weekday = new Date(`${today}T00:00:00Z`).getUTCDay();
  return { date: addDays(today, key === 'quickTomorrow' ? 1 : (8 - weekday) % 7 || 7), time: '09:00' };
}

interface Props {
  value: WhenState;
  onChange: (value: WhenState) => void;
  timeZone: string;
  /** The choices this workspace may use; 'now' alone hides the switch. */
  modes: WhenState['mode'][];
  /** The soonest a "later" time may be, in minutes from now (SMS and email campaigns need 5). */
  minLeadMinutes?: number;
}

export function WhenPicker({ value: w, onChange, timeZone, modes, minLeadMinutes }: Props) {
  const t = useTranslations('Broadcasts.schedule');
  const locale = useLocale();
  const sentence = useRuleSentence();
  const sendTime = useSendTime(timeZone);
  const [dateFields, setDateFields] = useState<{ id: string; field_name: string }[]>([]);
  const set = (patch: Partial<WhenState>) => onChange({ ...w, ...patch });

  useEffect(() => {
    if (w.mode !== 'repeat') return;
    void createClient()
      .from('custom_fields')
      .select('id, field_name')
      .in('field_type', ['date', 'datetime'])
      .is('table_id', null)
      .order('field_name')
      .then(({ data }) => setDateFields(data ?? []));
  }, [w.mode]);

  const weekdayName = new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' });
  const today = wallTime(new Date(), timeZone).slice(0, 10);
  const problem = whenProblem(w, timeZone, new Date(), minLeadMinutes);

  const next = w.mode === 'repeat' && !problem ? upcomingRuns(ruleFromWhen(w, timeZone), new Date()) : [];

  return (
    <div className="space-y-3">
      {modes.length > 1 && (
        <div>
          <p className="mb-1.5 text-sm font-medium text-foreground">{t('when')}</p>
          <RadioGroup aria-label={t('when')} value={w.mode} onValueChange={(mode) => set({ mode: mode as WhenState['mode'] })} className="flex flex-wrap gap-x-6 gap-y-2">
            {modes.map((m) => (
              <label key={m} className="flex cursor-pointer items-center gap-2 text-sm text-foreground">
                <RadioGroupItem value={m} />
                {t(m)}
              </label>
            ))}
          </RadioGroup>
        </div>
      )}

      {w.mode === 'later' && (
        <div className="space-y-2">
          <div className="flex flex-wrap gap-2">
            <DateTimePicker mode="date" value={w.date} min={today} onChange={(date) => set({ date })} className="w-52" aria-label={t('date')} />
            <Input type="time" value={w.time} onChange={(e) => set({ time: e.target.value })} className="w-32 bg-muted" aria-label={t('time')} />
          </div>
          <div className="flex flex-wrap gap-1.5">
            {QUICK.map((key) => (
              <Button key={key} type="button" variant="outline" size="sm" onClick={() => set(quickPick(key, timeZone))} className="h-7 text-xs text-muted-foreground">
                {t(key)}
              </Button>
            ))}
          </div>
        </div>
      )}

      {w.mode === 'repeat' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm text-muted-foreground">{t('every')}</span>
            <SegmentedControl<Frequency>
              noTruncate
              aria-label={t('every')}
              value={w.frequency}
              onChange={(frequency) => set({ frequency })}
              options={FREQUENCIES.map((f) => ({ value: f, label: t(`freq.${f}`) }))}
              className="max-w-full overflow-x-auto"
            />
          </div>

          {w.frequency === 'weekly' && (
            <div className="flex flex-wrap gap-1.5">
              {[1, 2, 3, 4, 5, 6, 0].map((d) => {
                const on = w.weekdays.includes(d);
                return (
                  <button
                    key={d}
                    type="button"
                    aria-pressed={on}
                    onClick={() => set({ weekdays: on ? w.weekdays.filter((x) => x !== d) : [...w.weekdays, d] })}
                    className={cn('h-9 min-w-11 rounded-full border px-2 text-xs font-medium transition-colors', on ? 'border-primary bg-primary text-primary-foreground' : 'border-border text-muted-foreground hover:bg-muted')}
                  >
                    {weekdayName.format(new Date(Date.UTC(2023, 0, 1 + d)))}
                  </button>
                );
              })}
            </div>
          )}

          {w.frequency === 'monthly' && (
            <label className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
              {t('dayOfMonth')}
              <Input type="number" min={1} max={31} value={w.monthDay} onChange={(e) => set({ monthDay: Math.min(31, Math.max(1, Number(e.target.value) || 1)) })} className="w-20 bg-muted" />
              {w.monthDay > 28 && <span className="text-xs">{t('monthHint')}</span>}
            </label>
          )}

          {w.frequency === 'contact_date' &&
            (dateFields.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t('noDateFields')}</p>
            ) : (
              <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                <select aria-label={t('dateField')} value={w.dateFieldId} onChange={(e) => set({ dateFieldId: e.target.value })} className={SELECT}>
                  <option value="">{t('dateField')}</option>
                  {dateFields.map((f) => (
                    <option key={f.id} value={f.id}>{f.field_name}</option>
                  ))}
                </select>
                <label className="flex items-center gap-2">
                  {t('daysBefore')}
                  <Input type="number" min={0} max={60} value={w.daysBefore} onChange={(e) => set({ daysBefore: Math.min(60, Math.max(0, Number(e.target.value) || 0)) })} className="w-20 bg-muted" />
                </label>
              </div>
            ))}

          <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            <label className="flex items-center gap-2">
              {t('time')}
              <Input type="time" value={w.repeatTime} onChange={(e) => set({ repeatTime: e.target.value })} className="w-32 bg-muted" />
            </label>
            <label className="flex items-center gap-2">
              {t('ends')}
              <select value={w.ends} onChange={(e) => set({ ends: e.target.value as WhenState['ends'] })} className={SELECT}>
                <option value="never">{t('never')}</option>
                <option value="date">{t('onDate')}</option>
                {w.frequency !== 'contact_date' && <option value="count">{t('after')}</option>}
              </select>
            </label>
            {w.ends === 'date' && <DateTimePicker mode="date" value={w.endsOn} min={today} onChange={(endsOn) => set({ endsOn })} className="w-52" aria-label={t('onDate')} />}
            {w.ends === 'count' && w.frequency !== 'contact_date' && (
              <label className="flex items-center gap-2">
                <Input type="number" min={1} max={1000} value={w.maxRuns} onChange={(e) => set({ maxRuns: Math.min(1000, Math.max(1, Number(e.target.value) || 1)) })} className="w-20 bg-muted" />
                {t('sends')}
              </label>
            )}
          </div>
        </div>
      )}

      {w.mode !== 'now' && (
        <div className="rounded-lg bg-primary/5 px-3 py-2 text-sm" aria-live="polite">
          {problem ? (
            <p className="text-muted-foreground">{t(problem)}</p>
          ) : w.mode === 'later' ? (
            <p className="text-foreground">{t('sentenceOnce', { date: sendTime(zonedInstant(w.date, w.time, timeZone)) })}</p>
          ) : (
            <>
              <p className="font-medium text-foreground">
                {sentence({ frequency: w.frequency, weekdays: w.weekdays, monthDay: w.monthDay, time: w.repeatTime, daysBefore: w.daysBefore, fieldName: dateFields.find((f) => f.id === w.dateFieldId)?.field_name })}
              </p>
              {w.frequency !== 'contact_date' && <p className="text-muted-foreground">{t('next', { dates: next.map(sendTime).join('  ·  ') })}</p>}
            </>
          )}
          <p className="mt-0.5 text-xs text-muted-foreground">{t('timezone', { zone: timeZone.replace(/_/g, ' ') })}</p>
        </div>
      )}
    </div>
  );
}
