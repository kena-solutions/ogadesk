'use client';

import { useCallback } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

import { handlePlanLimit } from '@/lib/billing/plan-limit';

export async function scheduleRequest(url: string, method: 'POST' | 'PATCH' | 'DELETE', body?: unknown): Promise<void> {
  const res = await fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) throw await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
}

const MESSAGES: Record<string, string> = {
  past: 'errPast',
  no_runs: 'errNoRuns',
  locked: 'errLocked',
  template_missing: 'errTemplate',
  date_field: 'errDateField',
  not_found: 'errNotFound',
  invalid: 'errInvalid',
  no_contacts: 'errNoContacts',
  unavailable: 'errUnavailable',
  no_sender: 'errNoSender',
};

/** Plan refusals open the upgrade dialog; everything else is a toast in plain words. */
export function useScheduleError(): (err: unknown) => void {
  const t = useTranslations('Broadcasts.schedule');
  return useCallback(
    (err: unknown) => {
      if (handlePlanLimit(err)) return;
      const code = (err as { code?: string })?.code;
      toast.error(t((code && MESSAGES[code]) || 'errGeneric'));
    },
    [t],
  );
}
