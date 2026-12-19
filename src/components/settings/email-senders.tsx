'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Check, ChevronDown, Loader2, MoreVertical, Trash2 } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { useEmailApi } from '@/components/settings/email-api';
import type { EmailDomain } from '@/lib/channels/email/domains';
import type { EmailSender } from '@/lib/channels/email/senders';
import { cn } from '@/lib/utils';

interface Draft {
  id: string | null;
  name: string;
  localPart: string;
  domainId: string;
}

/** The "Name <address>" cards of the Senders tab, with the add / edit popup. */
export function EmailSenders({ domains, senders, canEdit, onChange }: { domains: EmailDomain[]; senders: EmailSender[]; canEdit: boolean; onChange: (senders: EmailSender[]) => void }) {
  const t = useTranslations('Settings.emailDomain');
  const api = useEmailApi();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const ready = domains.filter((d) => d.sending_allowed);
  const domainOf = (id: string) => domains.find((d) => d.id === id);
  const address = (s: EmailSender) => `${s.local_part}@${domainOf(s.domain_id)?.domain ?? ''}`;
  const draftDomain = ready.find((d) => d.id === draft?.domainId) ?? ready[0];

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!draft || !draftDomain) return;
    setBusy(true);
    const d = await api<{ sender: EmailSender }>('/api/account/email-domain/senders', draft.id ? 'PATCH' : 'POST', { ...draft, domainId: draftDomain.id });
    setBusy(false);
    if (!d) return;
    onChange(draft.id ? senders.map((s) => (s.id === d.sender.id ? d.sender : s)) : [...senders, d.sender]);
    setDraft(null);
  }

  async function remove(s: EmailSender) {
    if (!window.confirm(t('sender.confirmRemove', { address: address(s) }))) return;
    if (await api(`/api/account/email-domain/senders?id=${s.id}`, 'DELETE')) onChange(senders.filter((x) => x.id !== s.id));
  }

  return (
    <div className="space-y-2">
      {canEdit ? (
        <div className="flex justify-end">
          <Button size="sm" onClick={() => setDraft({ id: null, name: '', localPart: '', domainId: ready[0]!.id })}>
            {t('sender.add')}
          </Button>
        </div>
      ) : null}

      {senders.length === 0 ? <p className="text-muted-foreground text-sm">{t('sender.none')}</p> : null}

      <ul className="space-y-2">
        {senders.map((s) => {
          const domain = domainOf(s.domain_id);
          const expanded = open === s.id;
          return (
            <li key={s.id} className="rounded-lg border">
              <div className="flex items-center gap-2 py-2 pr-2 pl-3">
                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-0.5 text-sm">
                  <span className="min-w-0 break-all">
                    {s.name} &lt;{address(s)}&gt;
                  </span>
                  <span className={cn('flex items-center gap-1.5 text-xs', domain?.sending_allowed ? 'text-muted-foreground' : 'text-destructive')}>
                    <span className={cn('size-2 rounded-full', domain?.sending_allowed ? 'bg-emerald-500' : 'bg-destructive')} />
                    {domain?.sending_allowed ? t('sender.verified') : t('status.pending')}
                  </span>
                </div>
                {canEdit ? (
                  <>
                    <Button variant="outline" size="sm" onClick={() => setDraft({ id: s.id, name: s.name, localPart: s.local_part, domainId: s.domain_id })}>
                      {t('sender.edit')}
                    </Button>
                    <DropdownMenu>
                      <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label={t('sender.options')} />}>
                        <MoreVertical className="size-4" />
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onClick={() => void remove(s)} className="text-destructive focus:text-destructive">
                          <Trash2 className="size-4" />
                          {t('remove')}
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </>
                ) : null}
                <Button variant="ghost" size="icon-sm" aria-expanded={expanded} aria-label={address(s)} onClick={() => setOpen(expanded ? null : s.id)}>
                  <ChevronDown className={cn('size-4 transition-transform', expanded && 'rotate-180')} />
                </Button>
              </div>
              {expanded && domain ? (
                <dl className="grid grid-cols-2 gap-3 border-t p-3 text-sm">
                  <div>
                    <dt className="text-muted-foreground text-xs">{t('sender.dkim')}</dt>
                    <dd className="flex items-center gap-1.5">
                      <span className="break-all">{domain.domain}</span>
                      {domain.dkim_status === 'verified' ? <Check className="size-4 shrink-0 text-emerald-500" /> : null}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground text-xs">{t('sender.dmarc')}</dt>
                    <dd>{domain.dmarc_status === 'verified' ? <Check className="size-4 text-emerald-500" /> : t('sender.notSet')}</dd>
                  </div>
                </dl>
              ) : null}
            </li>
          );
        })}
      </ul>

      <Dialog open={!!draft} onOpenChange={(next) => !next && setDraft(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{draft?.id ? t('sender.edit') : t('sender.add')}</DialogTitle>
          </DialogHeader>
          {draft && draftDomain ? (
            <form onSubmit={save} className="space-y-3">
              <label className="block space-y-1 text-sm font-medium">
                {t('sender.fromName')}
                <Input value={draft.name} maxLength={80} autoFocus onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
              </label>
              <div className="space-y-1 text-sm font-medium">
                {t('sender.fromEmail')}
                <div className="flex gap-2">
                  <Input className="min-w-0 flex-1" value={draft.localPart} placeholder="hello" aria-label={t('sender.fromEmail')} onChange={(e) => setDraft({ ...draft, localPart: e.target.value })} />
                  <select value={draftDomain.id} aria-label={t('domain')} onChange={(e) => setDraft({ ...draft, domainId: e.target.value })} className="border-input bg-background h-9 max-w-[55%] rounded-md border px-2 text-sm font-normal">
                    {ready.map((d) => (
                      <option key={d.id} value={d.id}>
                        @{d.domain}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              {/* How it looks in an inbox. */}
              <div className="bg-muted/50 rounded-lg p-3">
                <p className="text-muted-foreground mb-2 text-xs">{t('sender.preview')}</p>
                <div className="flex items-center gap-3">
                  <span className="bg-primary/15 text-primary flex size-9 shrink-0 items-center justify-center rounded-full text-sm font-semibold">{(draft.name.trim()[0] ?? '?').toUpperCase()}</span>
                  <div className="min-w-0 text-sm">
                    <p className="truncate font-medium">{draft.name.trim() || t('sender.fromName')}</p>
                    <p className="text-muted-foreground truncate text-xs">
                      {draft.localPart.trim().toLowerCase() || 'hello'}@{draftDomain.domain}
                    </p>
                  </div>
                </div>
              </div>
              <div className="flex justify-end">
                <Button type="submit" disabled={busy || !draft.name.trim() || !draft.localPart.trim()}>
                  {busy ? <Loader2 className="size-4 animate-spin" /> : null}
                  {draft.id ? t('sender.save') : t('sender.add')}
                </Button>
              </div>
            </form>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
