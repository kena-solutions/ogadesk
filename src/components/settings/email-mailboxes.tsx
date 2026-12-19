'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Copy, Loader2, Trash2 } from 'lucide-react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useEmailApi } from '@/components/settings/email-api';
import type { EmailDomain } from '@/lib/channels/email/domains';
import type { EmailMailbox } from '@/lib/channels/email/mailboxes';
import { cn } from '@/lib/utils';

/** Addresses whose mail lands in the Inbox, each with the one MX record it needs. */
export function EmailMailboxes({ domains, mailboxes, canEdit, onChange }: { domains: EmailDomain[]; mailboxes: EmailMailbox[]; canEdit: boolean; onChange: (mailboxes: EmailMailbox[]) => void }) {
  const t = useTranslations('Settings.emailDomain');
  const api = useEmailApi();
  const ready = domains.filter((d) => d.sending_allowed);
  const [localPart, setLocalPart] = useState('');
  const [subdomain, setSubdomain] = useState('');
  const [domainId, setDomainId] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const domain = ready.find((d) => d.id === domainId) ?? ready[0]!;

  async function add(e: React.FormEvent) {
    e.preventDefault();
    setBusy('add');
    const d = await api<{ mailbox: EmailMailbox }>('/api/account/email-domain/mailboxes', 'POST', { domainId: domain.id, localPart, subdomain });
    setBusy(null);
    if (!d) return;
    onChange([...mailboxes, d.mailbox]);
    setLocalPart('');
    setSubdomain('');
  }

  async function check(m: EmailMailbox) {
    setBusy(m.id);
    const d = await api<{ mailbox: EmailMailbox }>('/api/account/email-domain/mailboxes', 'PATCH', { id: m.id });
    setBusy(null);
    if (!d) return;
    onChange(mailboxes.map((x) => (x.id === m.id ? d.mailbox : x)));
    if (d.mailbox.mx_status !== 'verified') toast.info(t('mailbox.notYet'));
  }

  async function remove(m: EmailMailbox) {
    if (!window.confirm(t('mailbox.confirmRemove', { address: m.address }))) return;
    if (await api(`/api/account/email-domain/mailboxes?id=${m.id}`, 'DELETE')) onChange(mailboxes.filter((x) => x.id !== m.id));
  }

  const value = (label: string, text: string) => (
    <div className="min-w-0">
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd className="flex items-center gap-1">
        <code className="min-w-0 text-xs break-all">{text}</code>
        <Button variant="ghost" size="icon-sm" aria-label={`${t('mailbox.copy')} ${label}`} onClick={() => void navigator.clipboard.writeText(text).then(() => toast.success(t('mailbox.copied')))}>
          <Copy className="size-3.5" />
        </Button>
      </dd>
    </div>
  );

  return (
    <div className="space-y-2">
      {mailboxes.length === 0 ? <p className="text-muted-foreground text-sm">{t('mailbox.none')}</p> : null}
      <ul className="space-y-2">
        {mailboxes.map((m) => {
          const live = m.mx_status === 'verified' || m.mx_status === 'not_required';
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
                <div className="space-y-2 border-t p-3">
                  <p className="text-muted-foreground text-xs">{t('mailbox.addRecord')}</p>
                  <dl className="grid gap-2 sm:grid-cols-[auto_1fr_1fr_auto]">
                    <div>
                      <dt className="text-muted-foreground text-xs">{t('mailbox.type')}</dt>
                      <dd className="text-xs">MX</dd>
                    </div>
                    {value(t('mailbox.name'), m.host)}
                    {value(t('mailbox.value'), m.mx_target ?? 'inbound.postshiba.com')}
                    <div>
                      <dt className="text-muted-foreground text-xs">{t('mailbox.priority')}</dt>
                      <dd className="text-xs">10</dd>
                    </div>
                  </dl>
                  {canEdit ? (
                    <Button size="sm" variant="outline" disabled={busy === m.id} onClick={() => void check(m)}>
                      {busy === m.id ? <Loader2 className="size-4 animate-spin" /> : null}
                      {t('mailbox.check')}
                    </Button>
                  ) : null}
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>

      {canEdit ? (
        <form onSubmit={add} className="flex flex-wrap items-center gap-2">
          <Input className="w-32" value={localPart} onChange={(e) => setLocalPart(e.target.value)} placeholder="issues" aria-label={t('mailbox.address')} />
          <span className="text-muted-foreground text-sm">@</span>
          <Input className="w-36" value={subdomain} onChange={(e) => setSubdomain(e.target.value)} placeholder={t('mailbox.subdomain')} aria-label={t('mailbox.subdomain')} />
          <select value={domain.id} aria-label={t('domain')} onChange={(e) => setDomainId(e.target.value)} className="border-input bg-background h-9 rounded-md border px-2 text-sm">
            {ready.map((d) => (
              <option key={d.id} value={d.id}>
                {subdomain.trim() ? '.' : ''}
                {d.domain}
              </option>
            ))}
          </select>
          <Button type="submit" disabled={busy === 'add' || !localPart.trim()}>
            {busy === 'add' ? <Loader2 className="size-4 animate-spin" /> : null}
            {t('mailbox.add')}
          </Button>
        </form>
      ) : null}
    </div>
  );
}
