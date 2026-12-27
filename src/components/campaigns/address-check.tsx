'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Loader2 } from 'lucide-react';

import { Checkbox } from '@/components/ui/checkbox';
import { serializeAudience, type AudienceConfig } from '@/lib/broadcast-audience';
import type { AddressReport } from '@/lib/channels/email/address-report';

const PROBLEM_KEY = { format: 'checkFormat', typo: 'checkTypo', no_mail: 'checkNoMail', disposable: 'checkDisposable' } as const;

/** On the review step: addresses that look undeliverable, and whether to leave them out. */
export function AddressCheck({ audience, skip, onSkipChange }: { audience: AudienceConfig; skip: boolean; onSkipChange: (skip: boolean) => void }) {
  const t = useTranslations('EmailCampaigns');
  const [result, setResult] = useState<AddressReport | 'failed' | null>(null);
  const body = JSON.stringify({ audience: { ...serializeAudience(audience), contactIds: audience.contactIds } });

  useEffect(() => {
    let cancelled = false;
    void fetch('/api/campaigns/check-addresses', { method: 'POST', headers: { 'content-type': 'application/json' }, body })
      .then((r) => (r.ok ? (r.json() as Promise<AddressReport>) : null))
      .catch(() => null)
      .then((d) => !cancelled && setResult(d ?? 'failed'));
    return () => {
      cancelled = true;
    };
  }, [body]);

  // A pasted list is not saved as contacts until sending, so there is nothing to look at yet.
  const unchecked = audience.type === 'csv' || result === 'failed';
  const bad = result && result !== 'failed' ? Object.values(result.problems).reduce((a, b) => a + b, 0) : 0;

  return (
    <div className="space-y-2 rounded-lg border p-3 text-sm">
      <div className="flex items-start gap-3">
        <Checkbox id="skip-bad" checked={skip} onCheckedChange={(v) => onSkipChange(v === true)} className="mt-0.5" />
        <label htmlFor="skip-bad">
          <span className="font-medium">{t('checkSkip')}</span>
          <span className="text-muted-foreground block text-xs">{t('checkHint')}</span>
        </label>
      </div>
      {unchecked ? (
        <p className="text-muted-foreground text-xs">{t('checkLater')}</p>
      ) : !result ? (
        <p className="text-muted-foreground flex items-center gap-2 text-xs"><Loader2 className="size-3.5 animate-spin" /> {t('checkRunning')}</p>
      ) : (
        <>
          <p className={bad ? 'font-medium text-amber-500' : 'text-muted-foreground text-xs'}>{bad ? t('checkFound', { count: bad }) : t('checkClean')}</p>
          {bad ? (
            <details>
              <summary className="text-muted-foreground cursor-pointer text-xs">{t('checkShow')}</summary>
              <ul className="mt-1 space-y-1 text-xs">
                {result.examples.map((x) => (
                  <li key={x.email} className="flex justify-between gap-4">
                    <span className="min-w-0 truncate">{x.email}</span>
                    <span className="text-muted-foreground shrink-0">{x.suggestion ? t('checkSuggest', { domain: x.suggestion }) : t(PROBLEM_KEY[x.problem])}</span>
                  </li>
                ))}
              </ul>
              {bad > result.examples.length ? <p className="text-muted-foreground mt-1 text-xs">{t('checkMore', { count: bad - result.examples.length })}</p> : null}
            </details>
          ) : null}
          {result.roles ? <p className="text-muted-foreground text-xs">{t('checkRoles', { count: result.roles })}</p> : null}
        </>
      )}
    </div>
  );
}
