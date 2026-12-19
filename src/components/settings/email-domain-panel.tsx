'use client';

import { useCallback, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { Copy, Download, ExternalLink, Loader2 } from 'lucide-react';

import { useAuth } from '@/hooks/use-auth';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import type { EmailDomain } from '@/lib/channels/email/domains';
import { baseDomain, fullName, recordPurpose, shortName, zoneFile, type DnsHost } from '@/lib/channels/email/zone';
import { cn } from '@/lib/utils';

const ERRORS = ['invalid', 'reserved', 'taken', 'exists', 'not_configured', 'unavailable', 'provider'] as const;

/** One box of a DNS record, named as DNS providers name it. */
function RecordField({ label, value, hint, copyLabel, onCopy }: { label: string; value: string; hint?: string; copyLabel?: string; onCopy?: (value: string) => void }) {
  return (
    <div className="text-xs">
      <p className="text-muted-foreground mb-1 font-medium">{label}</p>
      <div className="flex items-center gap-2">
        <code className="bg-muted min-w-0 flex-1 rounded px-2 py-1.5 break-all">{value}</code>
        {onCopy ? (
          <button type="button" aria-label={`${copyLabel}: ${label}`} className="text-muted-foreground hover:text-foreground flex items-center gap-1" onClick={() => onCopy(value)}>
            <Copy className="size-3.5" />
            {copyLabel}
          </button>
        ) : null}
      </div>
      {hint ? <p className="text-muted-foreground mt-1 break-all">{hint}</p> : null}
    </div>
  );
}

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

  const name = domain?.domain;
  const [dns, setDns] = useState<{ domain: string; zone: string; host: DnsHost | null } | null>(null);
  useEffect(() => {
    if (!name) return;
    let cancelled = false;
    void fetch('/api/account/email-domain/dns')
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { zone: string; host: DnsHost | null } | null) => {
        if (!cancelled && d) setDns({ domain: name, ...d });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [name]);
  const where = dns && dns.domain === name ? dns : null;

  // While it is waiting and on screen, check again every 30 seconds. The server also checks every 5 minutes.
  const waiting = !!domain && !domain.sending_allowed && !domain.suspended && canEditSettings;
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      void fetch('/api/account/email-domain/verify', { method: 'POST' })
        .then((r) => (r.ok ? r.json() : null))
        .then((d: { domain?: EmailDomain } | null) => {
          if (!d?.domain) return;
          setDomain(d.domain);
          if (d.domain.sending_allowed) toast.success(t('verified'));
        })
        .catch(() => undefined);
    }, 30_000);
    return () => clearInterval(timer);
  }, [waiting, t]);

  function download(d: EmailDomain) {
    const zone = where?.zone ?? baseDomain(d.domain);
    const url = URL.createObjectURL(new Blob([zoneFile(d.dns_records, zone)], { type: 'text/plain' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${d.domain}-dns.txt`;
    a.click();
    URL.revokeObjectURL(url);
  }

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
            <div className="flex flex-wrap gap-2">
              {where?.host ? (
                <Button size="sm" render={<a href={where.host.url} target="_blank" rel="noreferrer" />}>
                  <ExternalLink className="size-3.5" />
                  {t('openHost', { host: where.host.name })}
                </Button>
              ) : null}
              <Button size="sm" variant="outline" onClick={() => download(domain)}>
                <Download className="size-3.5" />
                {t('download')}
              </Button>
            </div>
            <p className="text-muted-foreground text-xs">{t('importHint')}</p>
            <ol className="space-y-3">
              {domain.dns_records.map((r, i) => {
                const zone = where?.zone ?? baseDomain(domain.domain);
                const short = shortName(r.name, zone);
                return (
                  <li key={`${r.type}:${r.name}`} className="space-y-3 rounded-lg border p-3">
                    <div>
                      <p className="text-foreground text-sm font-semibold">{t('recordNumber', { number: i + 1, total: domain.dns_records.length })}</p>
                      <p className="text-muted-foreground text-xs">{t(`purpose.${recordPurpose(r.name)}`)}</p>
                    </div>
                    <RecordField label={t('field.type')} value={r.type} />
                    <RecordField label={t('field.name')} value={short} hint={t('field.fullName', { name: fullName(r.name, zone) })} copyLabel={t('copy')} onCopy={copy} />
                    <RecordField label={t('field.value')} value={r.value} copyLabel={t('copy')} onCopy={copy} />
                  </li>
                );
              })}
            </ol>
            {waiting ? (
              <p className="text-muted-foreground flex items-center gap-2 text-xs">
                <Loader2 className="size-3 animate-spin" />
                {t('autoCheck')}
              </p>
            ) : null}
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
