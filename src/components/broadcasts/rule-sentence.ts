'use client';

import { useCallback } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import type { Frequency } from '@/lib/broadcasts/schedule';

export interface SentenceRule {
  frequency: Frequency;
  weekdays: number[];
  monthDay: number | null;
  time: string;
  daysBefore: number;
  /** The date field's name (contact_date). */
  fieldName?: string;
}

/** "Every Monday and Thursday at 09:00", in the reader's language. */
export function useRuleSentence(): (rule: SentenceRule) => string {
  const t = useTranslations('Broadcasts.schedule');
  const locale = useLocale();
  return useCallback(
    (rule: SentenceRule) => {
      const [h, m] = rule.time.split(':').map(Number);
      const time = new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' }).format(
        new Date(Date.UTC(2023, 0, 1, h, m)),
      );
      if (rule.frequency === 'daily') return t('sentenceDaily', { time });
      if (rule.frequency === 'monthly') return t('sentenceMonthly', { day: rule.monthDay ?? 1, time });
      if (rule.frequency === 'weekly') {
        const name = new Intl.DateTimeFormat(locale, { weekday: 'long', timeZone: 'UTC' });
        // Monday first; 2023-01-01 was a Sunday.
        const days = [...rule.weekdays]
          .sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7))
          .map((d) => name.format(new Date(Date.UTC(2023, 0, 1 + d))));
        return t('sentenceWeekly', { days: new Intl.ListFormat(locale, { type: 'conjunction' }).format(days), time });
      }
      const field = rule.fieldName || t('dateField');
      return rule.daysBefore > 0
        ? t('sentenceDateBefore', { count: rule.daysBefore, field, time })
        : t('sentenceDate', { field, time });
    },
    [t, locale],
  );
}

/** A send time written in the workspace's time zone. */
export function useSendTime(timeZone: string): (at: string | Date) => string {
  const locale = useLocale();
  return useCallback(
    (at) =>
      new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone }).format(
        new Date(at),
      ),
    [locale, timeZone],
  );
}
