'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';

import { Input } from '@/components/ui/input';

/** The local date and time "datetime-local" shows, as an ISO time; null when empty or not a date. */
export const toIso = (local: string): string | null => {
  const d = local ? new Date(local) : null;
  return d && !Number.isNaN(d.getTime()) ? d.toISOString() : null;
};

/** Is the picked time (empty = now) too soon, judged against `base`, the time the form was opened? The server checks again. */
export const isTooSoon = (value: string, base: number): boolean => value !== '' && (toIso(value) === null || new Date(value).getTime() < base + 5 * 60_000);

/** The time the form was opened, for isTooSoon. */
export const useOpenedAt = (): number => useState(() => Date.now())[0];

/** An optional "send later" time. Empty means send now. */
export function ScheduleField({ value, onChange, openedAt }: { value: string; onChange: (v: string) => void; openedAt: number }) {
  const t = useTranslations('EmailCampaigns');
  const tooSoon = isTooSoon(value, openedAt);
  return (
    <div className="space-y-1 rounded-lg border p-3 text-sm">
      <label className="block font-medium">
        {t('scheduleLabel')}
        <Input type="datetime-local" className="mt-1 max-w-xs" value={value} onChange={(e) => onChange(e.target.value)} />
      </label>
      <p className={tooSoon ? 'text-xs text-red-500' : 'text-muted-foreground text-xs'}>{tooSoon ? t('scheduleTooSoon') : t('scheduleHint')}</p>
    </div>
  );
}
