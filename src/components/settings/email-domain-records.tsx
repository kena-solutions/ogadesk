'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { Copy, Download, ExternalLink, Loader2 } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { useEmailApi } from '@/components/settings/email-api';
import type { EmailDomain } from '@/lib/channels/email/domains';
import { baseDomain, fullName, shortName, zoneFile, type DnsHost } from '@/lib/channels/email/zone';

/** A table cell's value: click to copy it. */
function CopyCell({ value, label, title, onCopy }: { value: string; label: string; title?: string; onCopy: (value: string) => void }) {
  return (
    <td className="p-1 align-top">
      <button type="button" title={title ?? label} aria-label={`${label}: ${value}`} onClick={() => onCopy(value)} className="group hover:bg-muted flex w-full items-start gap-1.5 rounded px-1.5 py-1 text-left">
        <code className="min-w-0 break-all">{value}</code>
        <Copy className="text-muted-foreground group-hover:text-foreground mt-0.5 size-3 shrink-0" />
      </button>
    </td>
  );
}

/** The DNS step, only for a domain that is not connected yet. Checks itself while on screen. */
export function EmailDomainRecords({ domain, canEdit, onChange }: { domain: EmailDomain; canEdit: boolean; onChange: (domain: EmailDomain) => void }) {
  const t = useTranslations('Settings.emailDomain');
  const api = useEmailApi();
  const [busy, setBusy] = useState(false);
  const [where, setWhere] = useState<{ zone: string; host: DnsHost | null } | null>(null);
  const zone = where?.zone ?? baseDomain(domain.domain);

  useEffect(() => {
    let cancelled = false;
    void fetch(`/api/account/email-domain/dns?id=${domain.id}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { zone: string; host: DnsHost | null } | null) => {
        if (!cancelled && d) setWhere(d);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [domain.id]);

  // Every 30 seconds while visible. The server also checks every 5 minutes.
  const waiting = canEdit && !domain.suspended;
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      void fetch('/api/account/email-domain/verify', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: domain.id }) })
        .then((r) => (r.ok ? r.json() : null))
        .then((d: { domain?: EmailDomain } | null) => {
          if (!d?.domain) return;
          onChange(d.domain);
          if (d.domain.sending_allowed) toast.success(t('verified'));
        })
        .catch(() => undefined);
    }, 30_000);
    return () => clearInterval(timer);
  }, [waiting, domain.id, onChange, t]);

  async function verify() {
    setBusy(true);
    const d = await api<{ domain: EmailDomain }>('/api/account/email-domain/verify', 'POST', { id: domain.id });
    setBusy(false);
    if (!d) return;
    onChange(d.domain);
    toast[d.domain.sending_allowed ? 'success' : 'message'](t(d.domain.sending_allowed ? 'verified' : 'stillPending'));
  }

  function download() {
    const url = URL.createObjectURL(new Blob([zoneFile(domain.dns_records, zone)], { type: 'text/plain' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${domain.domain}-dns.txt`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const copy = (value: string) => navigator.clipboard.writeText(value).then(() => toast.success(t('copied')), () => toast.error(t('copyFailed')));

  return (
    <div className="space-y-2">
      {domain.last_verification_error ? <p className="text-destructive text-xs">{domain.last_verification_error}</p> : null}
      <p className="text-muted-foreground text-xs">{t('records')}</p>
      <div className="overflow-hidden rounded-lg border">
        <table className="w-full table-fixed text-xs">
          <thead className="bg-muted/50 text-muted-foreground text-left">
            <tr>
              <th className="w-16 p-2 font-medium">{t('field.type')}</th>
              <th className="w-2/5 p-2 font-medium">{t('field.name')}</th>
              <th className="p-2 font-medium">{t('field.value')}</th>
            </tr>
          </thead>
          <tbody className="divide-border divide-y">
            {domain.dns_records.map((r) => (
              <tr key={`${r.type}:${r.name}`}>
                <td className="p-2 align-top font-semibold">{r.type}</td>
                {/* The short name: most DNS hosts add the domain themselves. Hover shows it in full. */}
                <CopyCell value={shortName(r.name, zone)} label={t('copy')} title={fullName(r.name, zone)} onCopy={copy} />
                <CopyCell value={r.value} label={t('copy')} onCopy={copy} />
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {where?.host?.name === 'Cloudflare' ? <p className="text-muted-foreground text-xs">{t('proxyOff')}</p> : null}
      <div className="flex flex-wrap items-center gap-2">
        {where?.host ? (
          <Button size="sm" variant="outline" render={<a href={where.host.url} target="_blank" rel="noreferrer" />}>
            <ExternalLink className="size-3.5" />
            {t('openHost', { host: where.host.name })}
          </Button>
        ) : null}
        <Button size="sm" variant="outline" onClick={download}>
          <Download className="size-3.5" />
          {t('download')}
        </Button>
        {canEdit ? (
          <Button size="sm" className="ml-auto" disabled={busy} onClick={() => void verify()}>
            {busy ? <Loader2 className="size-4 animate-spin" /> : null}
            {t('verify')}
          </Button>
        ) : null}
      </div>
      {waiting ? (
        <p className="text-muted-foreground flex items-center gap-2 text-xs">
          <Loader2 className="size-3 animate-spin" />
          {t('autoCheck')}
        </p>
      ) : null}
    </div>
  );
}
