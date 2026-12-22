'use client';

import { useCallback } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

const ERRORS = ['invalid', 'reserved', 'taken', 'limit', 'not_ready', 'sender_taken', 'has_mail', 'not_configured', 'unavailable', 'provider'] as const;

/** Calls the email endpoints; shows the error and returns null when one fails. */
export function useEmailApi() {
  const t = useTranslations('Settings.emailDomain');
  return useCallback(
    async <T>(path: string, method: 'POST' | 'PATCH' | 'PUT' | 'DELETE', body?: unknown): Promise<T | null> => {
      const res = await fetch(path, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).catch(() => null);
      const data = (await res?.json().catch(() => null)) as (T & { error?: string }) | null;
      if (res?.ok && data) return data;
      toast.error(t(`errors.${ERRORS.find((e) => e === data?.error) ?? 'provider'}`));
      return null;
    },
    [t],
  );
}
