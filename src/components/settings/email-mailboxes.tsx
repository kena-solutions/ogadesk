'use client';

import { useCallback, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Info, Loader2, Trash2 } from 'lucide-react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useEmailApi } from '@/components/settings/email-api';
import { DnsSetup } from '@/components/settings/email-dns-setup';
import type { EmailDomain } from '@/lib/channels/email/domains';
import type { EmailMailbox } from '@/lib/channels/email/mailboxes';
import { cn } from '@/lib/utils';

const isLive = (m: EmailMailbox) => m.mx_status === 'verified' || m.mx_status === 'not_required';

/** One waiting mailbox's DNS step: the same box a domain gets. */
function MailboxDns({ mailbox, canEdit, onChange }: { mailbox: EmailMailbox; canEdit: boolean; onChange: (mailbox: EmailMailbox) => void }) {
  const t = useTranslations('Settings.emailDomain');
  const api = useEmailApi();
  const check = useCallback(
    async (auto: boolean) => {
      const d = auto
        ? await fetch('/api/account/email-domain/mailboxes', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: mailbox.id, auto: true }) })
            .then((r) => (r.ok ? (r.json() as Promise<{ mailbox: EmailMailbox }>) : null))
            .catch(() => null)
        : await api<{ mailbox: EmailMailbox }>('/api/account/email-domain/mailboxes', 'PATCH', { id: mailbox.id });
      if (!d) return null;
      onChange(d.mailbox);
      return isLive(d.mailbox);
    },
    [api, mailbox.id, onChange],
  );
  return <DnsSetup host={mailbox.host} domainId={mailbox.domain_id} records={mailbox.dns_records} canEdit={canEdit} waiting connectedText={t('mailbox.verified')} check={check} />;
}

/** "Also forward a copy to": one address, which must confirm by an emailed link before copies start. */
function MailboxForward({ mailbox, canEdit, onChange }: { mailbox: EmailMailbox; canEdit: boolean; onChange: (mailbox: EmailMailbox) => void }) {
  const t = useTranslations('Settings.emailDomain.mailbox.forward');
  const api = useEmailApi();
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const to = mailbox.forward_to;

  async function save(address: string | null) {
    setBusy(true);
    const d = await api<{ ok: boolean }>('/api/account/email-domain/mailboxes', 'PUT', { id: mailbox.id, forwardTo: address });
    setBusy(false);
    if (!d) return;
    onChange({ ...mailbox, forward_to: address, forward_confirmed: false });
    setValue('');
    if (address) toast.success(t('sent', { email: address }));
  }

  return (
    <div className="space-y-1.5 border-t p-3">
      <p className="text-sm font-medium">{t('title')}</p>
      {to ? (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="min-w-0 break-all">{mailbox.forward_confirmed ? t('on', { email: to }) : t('waiting', { email: to })}</span>
          {canEdit ? (
            <>
              {!mailbox.forward_confirmed ? (
                <Button variant="outline" size="sm" disabled={busy} onClick={() => void save(to)}>
                  {t('resend')}
                </Button>
              ) : null}
              <Button variant="ghost" size="sm" disabled={busy} className="text-muted-foreground hover:text-destructive" onClick={() => void save(null)}>
                {t('stop')}
              </Button>
            </>
          ) : null}
        </div>
      ) : canEdit ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void save(value.trim());
          }}
          className="flex flex-wrap items-center gap-2"
        >
          <Input className="w-64" type="email" value={value} onChange={(e) => setValue(e.target.value)} placeholder="you@gmail.com" aria-label={t('title')} />
          <Button type="submit" size="sm" disabled={busy || !value.trim()}>
            {busy ? <Loader2 className="size-4 animate-spin" /> : null}
            {t('save')}
          </Button>
        </form>
      ) : null}
      <p className="text-muted-foreground text-xs">{t('help')}</p>
    </div>
  );
}

/** Addresses whose mail lands in the Inbox, each with the one MX record it needs. */
export function EmailMailboxes({ domains, mailboxes, canEdit, onChange }: { domains: EmailDomain[]; mailboxes: EmailMailbox[]; canEdit: boolean; onChange: (update: (list: EmailMailbox[]) => EmailMailbox[]) => void }) {
  const t = useTranslations('Settings.emailDomain');
  const api = useEmailApi();
  const ready = domains.filter((d) => d.sending_allowed);
  const [localPart, setLocalPart] = useState('');
  const [subdomain, setSubdomain] = useState('');
  const [domainId, setDomainId] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const domain = ready.find((d) => d.id === domainId) ?? ready[0]!;
  const sub = subdomain.trim().toLowerCase();
  const address = `${localPart.trim().toLowerCase().replace(/@.*$/, '') || 'issues'}@${sub ? `${sub}.` : ''}${domain.domain}`;

  async function add(e: React.FormEvent) {
    e.preventDefault();
    setBusy('add');
    const d = await api<{ mailbox: EmailMailbox }>('/api/account/email-domain/mailboxes', 'POST', { domainId: domain.id, localPart, subdomain });
    setBusy(null);
    if (!d) return;
    onChange((list) => [...list, d.mailbox]);
    setLocalPart('');
    setSubdomain('');
  }

  const replace = useCallback((next: EmailMailbox) => onChange((list) => list.map((x) => (x.id === next.id ? next : x))), [onChange]);

  async function remove(m: EmailMailbox) {
    if (!window.confirm(t('mailbox.confirmRemove', { address: m.address }))) return;
    if (await api(`/api/account/email-domain/mailboxes?id=${m.id}`, 'DELETE')) onChange((list) => list.filter((x) => x.id !== m.id));
  }

  return (
    <div className="space-y-2">
      {mailboxes.length === 0 ? <p className="text-muted-foreground text-sm">{t('mailbox.none')}</p> : null}
      <ul className="space-y-2">
        {mailboxes.map((m) => {
          const live = isLive(m);
          return (
            <li key={m.id} className="rounded-lg border">
              <div className="flex items-center gap-2 py-1.5 pr-1.5 pl-3">
                <span className="min-w-0 flex-1 text-sm font-medium break-all">{m.address}</span>
                <span className={cn('shrink-0 rounded-full px-2 py-0.5 text-xs font-medium', live ? 'bg-primary/10 text-primary' : 'bg-muted text-muted-foreground')}>
                  {live ? t('status.ready') : t('status.pending')}
                </span>
                {canEdit ? (
                  <Button variant="ghost" size="icon-sm" aria-label={`${t('remove')} ${m.address}`} className="text-muted-foreground hover:text-destructive" onClick={() => void remove(m)}>
                    <Trash2 className="size-4" />
                  </Button>
                ) : null}
              </div>
              {!live ? (
                <div className="border-t p-3">
                  <MailboxDns mailbox={m} canEdit={canEdit} onChange={replace} />
                </div>
              ) : (
                <MailboxForward mailbox={m} canEdit={canEdit} onChange={replace} />
              )}
            </li>
          );
        })}
      </ul>

      {canEdit ? (
        <div className="space-y-1.5">
          <form onSubmit={add} className="flex flex-wrap items-center gap-2">
            <Input className="w-32" value={localPart} onChange={(e) => setLocalPart(e.target.value)} placeholder="issues" aria-label={t('mailbox.address')} />
            <span className="text-muted-foreground text-sm">@</span>
            <Input className="w-36" value={subdomain} onChange={(e) => setSubdomain(e.target.value)} placeholder={t('mailbox.subdomain')} aria-label={t('mailbox.subdomain')} />
            <select value={domain.id} aria-label={t('domain')} onChange={(e) => setDomainId(e.target.value)} className="border-input bg-background h-9 rounded-md border px-2 text-sm">
              {ready.map((d) => (
                <option key={d.id} value={d.id}>
                  {sub ? '.' : ''}
                  {d.domain}
                </option>
              ))}
            </select>
            <Button type="submit" disabled={busy === 'add' || !localPart.trim()}>
              {busy === 'add' ? <Loader2 className="size-4 animate-spin" /> : null}
              {t('mailbox.add')}
            </Button>
          </form>
          <p className="text-muted-foreground flex items-center gap-1 text-xs">
            <span>{t.rich('mailbox.preview', { address, b: (chunks) => <strong className="text-foreground">{chunks}</strong> })}</span>
            {/* Shows on hover, and on keyboard focus or a tap, so it works without a mouse. */}
            <span className="group relative inline-flex">
              <button type="button" aria-label={t('mailbox.helpLabel')} aria-describedby="mailbox-help" className="hover:text-foreground rounded p-0.5">
                <Info className="size-3.5" />
              </button>
              <span id="mailbox-help" role="tooltip" className="bg-popover text-popover-foreground pointer-events-none absolute bottom-full left-0 z-10 mb-1 hidden w-72 rounded-md border p-2 text-xs shadow-md group-focus-within:block group-hover:block">
                {t('mailbox.help')}
              </span>
            </span>
          </p>
        </div>
      ) : null}
    </div>
  );
}
