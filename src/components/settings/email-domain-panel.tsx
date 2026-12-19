'use client';

import { useCallback, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { ChevronDown, Loader2, Trash2 } from 'lucide-react';

import { useAuth } from '@/hooks/use-auth';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { useEmailApi } from '@/components/settings/email-api';
import { EmailDomainRecords } from '@/components/settings/email-domain-records';
import { EmailMailboxes } from '@/components/settings/email-mailboxes';
import { EmailTemplates } from '@/components/settings/email-templates';
import { EmailUsage } from '@/components/settings/email-usage';
import { EmailSmtp } from '@/components/settings/email-smtp';
import { EmailSenders } from '@/components/settings/email-senders';
import type { EmailDomain } from '@/lib/channels/email/domains';
import type { EmailMailbox } from '@/lib/channels/email/mailboxes';
import type { SmtpState } from '@/lib/channels/email/smtp';
import type { EmailSender } from '@/lib/channels/email/senders';
import { cn } from '@/lib/utils';

type Tab = 'senders' | 'mailboxes' | 'templates' | 'smtp' | 'domains';
type Data = { domains: EmailDomain[]; senders: EmailSender[]; mailboxes: EmailMailbox[] };

/** Settings > Email (and the popup in Integrations): the addresses you send from and receive at, and your domains. */
export function EmailDomainPanel({ bare = false }: { bare?: boolean }) {
  const t = useTranslations('Settings.emailDomain');
  const { canEditSettings } = useAuth();
  const api = useEmailApi();
  const [data, setData] = useState<Data | null>(null);
  const [smtp, setSmtp] = useState<SmtpState | null>(null);
  const [picked, setPicked] = useState<Tab | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [newDomain, setNewDomain] = useState('');

  useEffect(() => {
    let cancelled = false;
    void fetch('/api/account/email-domain', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null)
      .then((d: Partial<Data> | null) => {
        if (cancelled) return;
        const domains = d?.domains ?? [];
        setData({ domains, senders: d?.senders ?? [], mailboxes: d?.mailboxes ?? [] });
        setOpen(domains.find((x) => !x.sending_allowed)?.id ?? null);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Admins only, and only once the platform has SMTP logins switched on (or one already exists).
  useEffect(() => {
    if (!canEditSettings) return;
    let cancelled = false;
    void fetch('/api/account/email-domain/smtp', { cache: 'no-store' })
      .then((r) => (r.ok ? (r.json() as Promise<SmtpState>) : null))
      .catch(() => null)
      .then((s) => !cancelled && setSmtp(s));
    return () => {
      cancelled = true;
    };
  }, [canEditSettings]);

  const changed = useCallback((next: EmailDomain) => {
    setData((d) => (d ? { ...d, domains: d.domains.map((x) => (x.id === next.id ? next : x)) } : d));
  }, []);

  if (!data) return <Loader2 className="text-muted-foreground size-5 animate-spin" />;

  const ready = data.domains.filter((d) => d.sending_allowed);
  const showSmtp = !!smtp && (smtp.reason !== 'off' || !!smtp.credential);
  const tabs: Tab[] = ['senders', 'mailboxes', 'templates', ...(showSmtp ? (['smtp'] as const) : []), 'domains'];
  const tab: Tab = picked ?? (ready.length > 0 ? 'senders' : 'domains');
  async function addDomain(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    const d = await api<{ domain: EmailDomain }>('/api/account/email-domain', 'POST', { domain: newDomain });
    setBusy(false);
    if (!d) return;
    setData((cur) => (cur ? { ...cur, domains: [...cur.domains, d.domain] } : cur));
    setOpen(d.domain.id);
    setNewDomain('');
  }

  async function removeDomain(d: EmailDomain) {
    if (!window.confirm(t('confirmRemove', { domain: d.domain }))) return;
    if (!(await api(`/api/account/email-domain?id=${d.id}`, 'DELETE'))) return;
    setData((cur) =>
      cur
        ? { domains: cur.domains.filter((x) => x.id !== d.id), senders: cur.senders.filter((s) => s.domain_id !== d.id), mailboxes: cur.mailboxes.filter((m) => m.domain_id !== d.id) }
        : cur,
    );
  }

  const remove = (label: string, onClick: () => void) =>
    canEditSettings ? (
      <Button variant="ghost" size="icon-sm" aria-label={`${t('remove')} ${label}`} className="text-muted-foreground hover:text-destructive" onClick={onClick}>
        <Trash2 className="size-4" />
      </Button>
    ) : null;

  const body = (
    <div className="space-y-3">
      <div role="tablist" className="bg-muted/60 flex w-fit gap-1 rounded-lg p-1">
        {tabs.map((id) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setPicked(id)} className={cn('rounded-md px-3 py-1 text-sm font-medium', tab === id ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground')}>
            {t(`tabs.${id}`)}
          </button>
        ))}
      </div>

      {tab === 'templates' ? (
        <EmailTemplates canEdit={canEditSettings} />
      ) : tab === 'smtp' && smtp ? (
        <EmailSmtp state={smtp} onChange={setSmtp} />
      ) : tab !== 'domains' ? (
        ready.length === 0 ? (
          <button type="button" className="text-primary text-sm hover:underline" onClick={() => setPicked('domains')}>
            {t('sender.needDomain')}
          </button>
        ) : tab === 'mailboxes' ? (
          <EmailMailboxes domains={data.domains} mailboxes={data.mailboxes} canEdit={canEditSettings} onChange={(mailboxes) => setData((d) => (d ? { ...d, mailboxes } : d))} />
        ) : (
          <EmailSenders domains={data.domains} senders={data.senders} canEdit={canEditSettings} onChange={(senders) => setData((d) => (d ? { ...d, senders } : d))} />
        )
      ) : (
        <>
          {data.domains.length > 0 ? (
            <ul className="divide-border divide-y rounded-lg border">
              {data.domains.map((d) => {
                const pending = !d.sending_allowed;
                const expanded = pending && open === d.id;
                return (
                  <li key={d.id} className="py-1.5 pr-1.5 pl-3">
                    <div className="flex items-center gap-2">
                      <button type="button" disabled={!pending} aria-expanded={pending ? expanded : undefined} onClick={() => setOpen(expanded ? null : d.id)} className="flex min-w-0 flex-1 items-center gap-2 text-left">
                        <span className="truncate text-sm font-medium">{d.domain}</span>
                        <span className={cn('shrink-0 rounded-full px-2 py-0.5 text-xs font-medium', d.suspended ? 'bg-destructive/10 text-destructive' : d.sending_allowed ? 'bg-primary/10 text-primary' : 'bg-muted text-muted-foreground')}>
                          {d.suspended ? t('status.suspended') : d.sending_allowed ? t('status.ready') : t('status.pending')}
                        </span>
                        {pending ? <ChevronDown className={cn('text-muted-foreground size-4 shrink-0 transition-transform', expanded && 'rotate-180')} /> : null}
                      </button>
                      {remove(d.domain, () => void removeDomain(d))}
                    </div>
                    {expanded ? (
                      <div className="pt-2 pr-1.5 pb-1.5">
                        <EmailDomainRecords domain={d} canEdit={canEditSettings} onChange={changed} />
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="text-muted-foreground text-sm">{t('hint')}</p>
          )}
          {canEditSettings ? (
            <form onSubmit={addDomain} className="flex flex-wrap gap-2">
              <Input className="max-w-xs" value={newDomain} onChange={(e) => setNewDomain(e.target.value)} placeholder="mail.example.com" aria-label={t('domain')} />
              <Button type="submit" variant={data.domains.length > 0 ? 'outline' : 'default'} disabled={busy || !newDomain.trim()}>
                {busy ? <Loader2 className="size-4 animate-spin" /> : null}
                {t('add')}
              </Button>
            </form>
          ) : data.domains.length === 0 ? (
            <p className="text-muted-foreground text-sm">{t('adminOnly')}</p>
          ) : null}
        </>
      )}
      {ready.length > 0 ? <EmailUsage /> : null}
    </div>
  );

  return bare ? (
    body
  ) : (
    <Card>
      <CardContent className="p-4">{body}</CardContent>
    </Card>
  );
}
