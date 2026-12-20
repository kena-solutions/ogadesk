'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { Copy, Download, ExternalLink, Loader2 } from 'lucide-react';

import { Button } from '@/components/ui/button';
import type { DnsRecord } from '@/lib/channels/email/postshiba';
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

/**
 * The DNS step for a domain or a mailbox that is not connected yet: the records, where to add them,
 * a file to import, and a check that also runs by itself while the page is open.
 * `check(auto)` asks the server and returns true once connected, or null if the call failed.
 */
export function DnsSetup({
  host,
  domainId,
  records,
  canEdit,
  waiting,
  error,
  connectedText,
  check,
}: {
  /** The domain or address host the records belong to. */
  host: string;
  /** The saved domain whose DNS host we look up (a mailbox passes its domain's id). */
  domainId: string;
  records: DnsRecord[];
  canEdit: boolean;
  /** False while paused (suspended): no automatic checks. */
  waiting: boolean;
  error?: string | null;
  connectedText: string;
  check: (auto: boolean) => Promise<boolean | null>;
}) {
  const t = useTranslations('Settings.emailDomain');
  const [busy, setBusy] = useState(false);
  const [where, setWhere] = useState<{ zone: string; host: DnsHost | null } | null>(null);
  const zone = where?.zone ?? baseDomain(host);
  const hasPriority = records.some((r) => r.priority !== undefined);

  useEffect(() => {
    let cancelled = false;
    void fetch(`/api/account/email-domain/dns?id=${domainId}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { zone: string; host: DnsHost | null } | null) => {
        if (!cancelled && d) setWhere(d);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [domainId]);

  // Every 30 seconds while visible. The server looks in DNS first and only then asks the provider; it also checks every 5 minutes.
  const active = canEdit && waiting;
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      void check(true).then((connected) => connected && toast.success(connectedText));
    }, 30_000);
    return () => clearInterval(timer);
  }, [active, check, connectedText]);

  async function verify() {
    setBusy(true);
    const connected = await check(false);
    setBusy(false);
    if (connected !== null) toast[connected ? 'success' : 'message'](connected ? connectedText : t('stillPending'));
  }

  function download() {
    const url = URL.createObjectURL(new Blob([zoneFile(records, zone)], { type: 'text/plain' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${host}-dns.txt`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const copy = (value: string) => navigator.clipboard.writeText(value).then(() => toast.success(t('copied')), () => toast.error(t('copyFailed')));

  return (
    <div className="space-y-2">
      {error ? <p className="text-destructive text-xs">{error}</p> : null}
      <p className="text-muted-foreground text-xs">{t('records')}</p>
      <div className="overflow-hidden rounded-lg border">
        <table className="w-full table-fixed text-xs">
          <colgroup>
            <col className="w-16" />
            <col className="w-2/5" />
            <col />
            {hasPriority ? <col className="w-20" /> : null}
          </colgroup>
          <thead className="bg-muted/50 text-muted-foreground text-left">
            <tr>
              <th className="p-2 font-medium">{t('field.type')}</th>
              <th className="p-2 font-medium">{t('field.name')}</th>
              <th className="p-2 font-medium">{t('field.value')}</th>
              {hasPriority ? <th className="p-2 font-medium">{t('field.priority')}</th> : null}
            </tr>
          </thead>
          <tbody className="divide-border divide-y">
            {records.map((r) => (
              <tr key={`${r.type}:${r.name}`}>
                <td className="p-2 align-top font-semibold">{r.type}</td>
                {/* The short name: most DNS hosts add the domain themselves. Hover shows it in full. */}
                <CopyCell value={shortName(r.name, zone)} label={t('copy')} title={fullName(r.name, zone)} onCopy={copy} />
                <CopyCell value={r.value} label={t('copy')} onCopy={copy} />
                {hasPriority ? <td className="p-2 align-top">{r.priority ?? ''}</td> : null}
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
      {active ? (
        <p className="text-muted-foreground flex items-center gap-2 text-xs">
          <Loader2 className="size-3 animate-spin" />
          {t('autoCheck')}
        </p>
      ) : null}
    </div>
  );
}
