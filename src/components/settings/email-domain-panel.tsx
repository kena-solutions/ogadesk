'use client';

import { useCallback, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { Copy, Loader2 } from 'lucide-react';

import { useAuth } from '@/hooks/use-auth';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import type { EmailDomain } from '@/lib/channels/email/domains';
import { cn } from '@/lib/utils';

const ERRORS = ['invalid', 'reserved', 'taken', 'exists', 'not_configured', 'unavailable', 'provider'] as const;

/** Settings > Email: add your domain, copy the DNS records, verify. */
export function EmailDomainPanel() {
  const t = useTranslations('Settings.emailDomain');
  const { canEditSettings } = useAuth();
  const [domain, setDomain] = useState<EmailDomain | null | undefined>(undefined);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void fetch('/api/account/email-domain', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { domain: EmailDomain | null } | null) => {
        if (!cancelled) setDomain(d?.domain ?? null);
      })
      .catch(() => {
        if (!cancelled) setDomain(null);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const call = useCallback(
    async (path: string, method: 'POST' | 'DELETE', body?: unknown) => {
      setBusy(true);
      try {
        const res = await fetch(path, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
        const d = (await res.json().catch(() => null)) as { domain?: EmailDomain | null; error?: string } | null;
        if (!res.ok || !d) {
          const code = ERRORS.find((e) => e === d?.error) ?? 'provider';
          toast.error(t(`errors.${code}`));
          return null;
        }
        setDomain(d.domain ?? null);
        return d;
      } catch {
        toast.error(t('errors.provider'));
        return null;
      } finally {
        setBusy(false);
      }
    },
    [t],
  );

  async function verify() {
    const d = await call('/api/account/email-domain/verify', 'POST');
    if (d?.domain) toast[d.domain.sending_allowed ? 'success' : 'message'](d.domain.sending_allowed ? t('verified') : t('stillPending'));
  }

  const copy = (value: string) => navigator.clipboard.writeText(value).then(() => toast.success(t('copied')), () => toast.error(t('copyFailed')));

  if (domain === undefined) return <Loader2 className="text-muted-foreground size-5 animate-spin" />;

  return (
    <Card>
      <CardContent className="space-y-4 p-4">
        <div>
          <p className="text-foreground text-sm font-medium">{t('title')}</p>
          <p className="text-muted-foreground mt-0.5 text-xs">{t('hint')}</p>
        </div>

        {domain === null ? (
          canEditSettings ? (
            <form
              className="flex flex-wrap gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void call('/api/account/email-domain', 'POST', { domain: input });
              }}
            >
              <Input className="max-w-xs" value={input} onChange={(e) => setInput(e.target.value)} placeholder="mail.example.com" aria-label={t('domain')} />
              <Button type="submit" disabled={busy || !input.trim()}>
                {busy ? <Loader2 className="size-4 animate-spin" /> : null}
                {t('add')}
              </Button>
            </form>
          ) : (
            <p className="text-muted-foreground text-sm">{t('adminOnly')}</p>
          )
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-semibold">{domain.domain}</span>
              <span className={cn('rounded-full px-2 py-0.5 text-xs font-medium', domain.suspended ? 'bg-destructive/10 text-destructive' : domain.sending_allowed ? 'bg-primary/10 text-primary' : 'bg-muted text-muted-foreground')}>
                {domain.suspended ? t('status.suspended') : domain.sending_allowed ? t('status.ready') : t('status.pending')}
              </span>
            </div>
            {domain.last_verification_error && !domain.sending_allowed ? (
              <p className="text-destructive text-xs">{domain.last_verification_error}</p>
            ) : null}
            <p className="text-muted-foreground text-xs">{t('records')}</p>
            <ul className="divide-border divide-y rounded-lg border">
              {domain.dns_records.map((r) => (
                <li key={`${r.type}:${r.name}`} className="grid gap-1 p-3 text-xs sm:grid-cols-[4rem_1fr]">
                  <span className="font-semibold">{r.type}</span>
                  <div className="min-w-0 space-y-1">
                    {[r.name, r.value].map((v, i) => (
                      <div key={i} className="flex items-start gap-2">
                        <code className="bg-muted min-w-0 flex-1 rounded px-1.5 py-0.5 break-all">{v}</code>
                        <button type="button" aria-label={t('copy')} className="text-muted-foreground hover:text-foreground" onClick={() => void copy(v)}>
                          <Copy className="size-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                </li>
              ))}
            </ul>
            {canEditSettings ? (
              <div className="flex flex-wrap justify-end gap-2">
                <Button
                  variant="outline"
                  disabled={busy}
                  onClick={() => {
                    if (window.confirm(t('confirmRemove', { domain: domain.domain }))) void call('/api/account/email-domain', 'DELETE');
                  }}
                >
                  {t('remove')}
                </Button>
                <Button disabled={busy} onClick={() => void verify()}>
                  {busy ? <Loader2 className="size-4 animate-spin" /> : null}
                  {t('verify')}
                </Button>
              </div>
            ) : null}
          </>
        )}
      </CardContent>
    </Card>
  );
}
