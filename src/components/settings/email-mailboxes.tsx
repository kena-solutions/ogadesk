'use client';

import { useCallback, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Info, Loader2, Pencil, Plus, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useEmailApi } from '@/components/settings/email-api';
import { DnsSetup } from '@/components/settings/email-dns-setup';
import type { EmailDomain } from '@/lib/channels/email/domains';
import type { MailboxForward } from '@/lib/channels/email/forward-list';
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

const EMAIL = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/;
const MAX_FORWARDS = 5;

/**
 * "Also forward a copy to": type an address and press Enter (or comma) and it becomes a chip. Chips not yet saved
 * can be cancelled with their x; Save sends each address its confirmation link. Saved chips show whether the
 * address has confirmed, and their x stops forwarding to it.
 */
function MailboxForward({ mailbox, canEdit, onForwards, bare }: { mailbox: EmailMailbox; canEdit: boolean; onForwards: (forwards: MailboxForward[]) => void; bare?: boolean }) {
  const t = useTranslations('Settings.emailDomain.mailbox.forward');
  const api = useEmailApi();
  const [draft, setDraft] = useState<string[]>([]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const saved = mailbox.forwards;
  const room = MAX_FORWARDS - saved.length - draft.length;

  function take(raw: string) {
    const parts = raw.split(/[\s,;]+/).map((x) => x.trim().toLowerCase()).filter(Boolean);
    const next = [...draft];
    let rejected = false;
    for (const p of parts) {
      if (!EMAIL.test(p) || p.endsWith(`@${mailbox.host}`)) rejected = true;
      else if (!next.includes(p) && !saved.some((f) => f.address === p) && next.length < MAX_FORWARDS - saved.length) next.push(p);
    }
    setDraft(next);
    setText(rejected ? parts.filter((p) => !EMAIL.test(p)).join(' ') : '');
    if (rejected) toast.error(t('invalid'));
  }

  async function save() {
    const all = text.trim() ? [...draft, text.trim().toLowerCase()] : draft;
    if (all.length === 0 || all.some((x) => !EMAIL.test(x))) return toast.error(t('invalid'));
    setBusy(true);
    const d = await api<{ ok: boolean }>('/api/account/email-domain/mailboxes', 'PUT', { id: mailbox.id, add: all });
    setBusy(false);
    if (!d) return;
    onForwards([...saved, ...all.filter((x) => !saved.some((f) => f.address === x)).map((address) => ({ address, confirmed: false }))]);
    setDraft([]);
    setText('');
    toast.success(t('sent', { count: all.length }));
  }

  async function stop(address: string) {
    const d = await api<{ ok: boolean }>('/api/account/email-domain/mailboxes', 'PUT', { id: mailbox.id, remove: address });
    if (d) onForwards(saved.filter((f) => f.address !== address));
  }

  async function resend(address: string) {
    if (await api<{ ok: boolean }>('/api/account/email-domain/mailboxes', 'PUT', { id: mailbox.id, add: [address] })) toast.success(t('sent', { count: 1 }));
  }

  const chip = 'inline-flex max-w-full items-center gap-1 rounded-full border py-0.5 pr-1 pl-2.5 text-xs';
  return (
    <div className={bare ? 'space-y-2' : 'space-y-2 border-t p-3'}>
      <p className="text-sm font-medium">{t('title')}</p>
      {saved.length > 0 || draft.length > 0 ? (
        <ul className="flex flex-wrap gap-1.5">
          {saved.map((f) => (
            <li key={f.address} className={cn(chip, f.confirmed ? 'bg-primary/10 text-primary border-primary/20' : 'bg-muted text-foreground')}>
              <span className="truncate">{f.address}</span>
              <span className="text-muted-foreground">{f.confirmed ? t('chipOn') : t('chipWaiting')}</span>
              {canEdit && !f.confirmed ? (
                <button type="button" className="text-muted-foreground hover:text-foreground px-1 underline" onClick={() => void resend(f.address)}>
                  {t('resend')}
                </button>
              ) : null}
              {canEdit ? (
                <button type="button" aria-label={`${t('stop')} ${f.address}`} className="text-muted-foreground hover:text-destructive rounded-full p-0.5" onClick={() => void stop(f.address)}>
                  <X className="size-3" />
                </button>
              ) : null}
            </li>
          ))}
          {draft.map((address) => (
            <li key={address} className={cn(chip, 'border-dashed')}>
              <span className="truncate">{address}</span>
              <button type="button" aria-label={`${t('cancel')} ${address}`} className="text-muted-foreground hover:text-destructive rounded-full p-0.5" onClick={() => setDraft(draft.filter((x) => x !== address))}>
                <X className="size-3" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {canEdit && room > 0 ? (
        <div className="flex flex-wrap items-center gap-2">
          <Input
            className="w-64"
            type="email"
            value={text}
            onChange={(e) => (e.target.value.endsWith(',') ? take(e.target.value) : setText(e.target.value))}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                if (text.trim()) take(text);
              }
            }}
            placeholder="you@gmail.com"
            aria-label={t('title')}
          />
          <Button type="button" size="sm" disabled={busy || (draft.length === 0 && !text.trim())} onClick={() => void save()}>
            {busy ? <Loader2 className="size-4 animate-spin" /> : null}
            {t('save')}
          </Button>
          {draft.length > 0 ? (
            <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => { setDraft([]); setText(''); }}>
              {t('cancel')}
            </Button>
          ) : null}
        </div>
      ) : null}
      <p className="text-muted-foreground text-xs">{t('help')}</p>
    </div>
  );
}

/** The pencil panel: the name on replies, the name before the @, and who else gets a copy. */
function MailboxEdit({ mailbox, canEdit, onChange, onForwards, onDone }: { mailbox: EmailMailbox; canEdit: boolean; onChange: (mailbox: EmailMailbox) => void; onForwards: (forwards: MailboxForward[]) => void; onDone: () => void }) {
  const t = useTranslations('Settings.emailDomain.mailbox');
  const api = useEmailApi();
  const [senderName, setSenderName] = useState(mailbox.sender_name ?? '');
  const [localPart, setLocalPart] = useState(mailbox.address.split('@')[0] ?? '');
  const [busy, setBusy] = useState<'name' | 'rename' | null>(null);
  const atHost = `@${mailbox.address.split('@')[1] ?? ''}`;
  const renamed = localPart.trim().toLowerCase() !== (mailbox.address.split('@')[0] ?? '');

  async function saveName() {
    setBusy('name');
    const d = await api<{ sender_name: string | null }>('/api/account/email-domain/mailboxes', 'PUT', { id: mailbox.id, senderName });
    setBusy(null);
    if (!d) return;
    onChange({ ...mailbox, sender_name: d.sender_name });
    toast.success(t('saved'));
  }

  async function rename() {
    if (!window.confirm(t('renameWarn', { old: mailbox.address, address: `${localPart.trim().toLowerCase()}${atHost}` }))) return;
    setBusy('rename');
    const d = await api<{ mailbox: EmailMailbox }>('/api/account/email-domain/mailboxes', 'PUT', { id: mailbox.id, localPart });
    setBusy(null);
    if (!d) return;
    onChange({ ...d.mailbox, forwards: mailbox.forwards });
    toast.success(t('saved'));
  }

  return (
    <div className="space-y-3 border-t p-3">
      <div className="space-y-1">
        <p className="text-sm font-medium">{t('senderName')}</p>
        <div className="flex flex-wrap items-center gap-2">
          <Input className="w-64" maxLength={80} value={senderName} onChange={(e) => setSenderName(e.target.value)} placeholder={t('senderNamePlaceholder')} aria-label={t('senderName')} disabled={!canEdit} />
          {canEdit ? (
            <Button size="sm" disabled={busy !== null || senderName.trim() === (mailbox.sender_name ?? '')} onClick={() => void saveName()}>
              {busy === 'name' ? <Loader2 className="size-4 animate-spin" /> : null}
              {t('save')}
            </Button>
          ) : null}
        </div>
        <p className="text-muted-foreground text-xs">{t('senderNameHelp')}</p>
      </div>
      <div className="space-y-1">
        <p className="text-sm font-medium">{t('mailboxName')}</p>
        <div className="flex flex-wrap items-center gap-2">
          <Input className="w-40" value={localPart} onChange={(e) => setLocalPart(e.target.value)} aria-label={t('mailboxName')} disabled={!canEdit} />
          <span className="text-muted-foreground text-sm break-all">{atHost}</span>
          {canEdit ? (
            <Button size="sm" disabled={busy !== null || !renamed || !localPart.trim()} onClick={() => void rename()}>
              {busy === 'rename' ? <Loader2 className="size-4 animate-spin" /> : null}
              {t('rename')}
            </Button>
          ) : null}
        </div>
      </div>
      <MailboxForward mailbox={mailbox} canEdit={canEdit} onForwards={onForwards} bare />
      <Button variant="outline" size="sm" onClick={onDone}>
        {t('done')}
      </Button>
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
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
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
    setAdding(false);
  }

  // A DNS check answers without the forward list, so keep the one already on screen.
  const replace = useCallback((next: EmailMailbox) => onChange((list) => list.map((x) => (x.id === next.id ? { ...next, forwards: x.forwards } : x))), [onChange]);
  const setForwards = useCallback((id: string, forwards: MailboxForward[]) => onChange((list) => list.map((x) => (x.id === id ? { ...x, forwards } : x))), [onChange]);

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
                {live ? (
                  <Button variant="ghost" size="icon-sm" aria-label={`${t('mailbox.edit')} ${m.address}`} aria-expanded={editing === m.id} className="text-muted-foreground" onClick={() => setEditing(editing === m.id ? null : m.id)}>
                    <Pencil className="size-4" />
                  </Button>
                ) : null}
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
              ) : editing === m.id ? (
                <MailboxEdit mailbox={m} canEdit={canEdit} onChange={(next) => onChange((list) => list.map((x) => (x.id === next.id ? next : x)))} onForwards={(f) => setForwards(m.id, f)} onDone={() => setEditing(null)} />
              ) : m.sender_name || m.forwards.length > 0 ? (
                <div className="text-muted-foreground flex flex-wrap items-center gap-1.5 border-t px-3 py-2 text-xs">
                  {m.sender_name ? <span className="text-foreground">{m.sender_name}</span> : null}
                  {m.forwards.map((f) => (
                    <span key={f.address} className={cn('rounded-full border px-2 py-0.5', f.confirmed ? 'bg-primary/10 text-primary border-primary/20' : 'bg-muted')}>
                      {f.address}
                    </span>
                  ))}
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>

      {canEdit && !adding ? (
        <Button variant="outline" size="sm" onClick={() => setAdding(true)}>
          <Plus className="size-4" />
          {t('mailbox.add')}
        </Button>
      ) : null}
      {canEdit && adding ? (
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
            <Button type="button" variant="ghost" onClick={() => setAdding(false)}>
              {t('mailbox.cancel')}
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
