'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Check, ChevronsUpDown, Loader2, Plus, X } from 'lucide-react';

import { useEmailApi } from '@/components/settings/email-api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useAuth } from '@/hooks/use-auth';
import type { EmailDomain } from '@/lib/channels/email/domains';
import type { EmailSender } from '@/lib/channels/email/senders';
import { cn } from '@/lib/utils';

/**
 * "Send from": the workspace's senders ("Name <address>"), with add and remove in the list itself, like the tag
 * popover. Picking one sets the From address and name together. An empty value means "choose when sending".
 */
export function SenderPicker({ value, onChange, disabled, label }: { value: string; onChange: (id: string) => void; disabled?: boolean; label?: string }) {
  const t = useTranslations('EmailSenderPicker');
  const api = useEmailApi();
  const { canEditSettings } = useAuth();
  const [open, setOpen] = useState(false);
  const [domains, setDomains] = useState<EmailDomain[]>([]);
  const [senders, setSenders] = useState<EmailSender[] | null>(null);
  const [name, setName] = useState('');
  const [local, setLocal] = useState('');
  const [domainId, setDomainId] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const r = await fetch('/api/account/email-domain', { cache: 'no-store' }).catch(() => null);
    const d = r?.ok ? ((await r.json()) as { domains: EmailDomain[]; senders: EmailSender[] }) : null;
    setDomains(d?.domains ?? []);
    setSenders(d?.senders ?? []);
  }, []);

  useEffect(() => {
    let cancelled = false;
    void load().then(() => cancelled);
    return () => void (cancelled = true);
  }, [load]);

  const ready = domains.filter((d) => d.sending_allowed);
  const domainOf = (id: string) => domains.find((d) => d.id === id)?.domain ?? '';
  const addressOf = (s: EmailSender) => `${s.local_part}@${domainOf(s.domain_id)}`;
  const chosen = senders?.find((s) => s.id === value) ?? null;
  const pickedDomain = ready.find((d) => d.id === domainId) ?? ready[0];

  async function add() {
    if (!pickedDomain || !name.trim() || !local.trim() || busy) return;
    setBusy(true);
    const d = await api<{ sender: EmailSender }>('/api/account/email-domain/senders', 'POST', { domainId: pickedDomain.id, localPart: local, name });
    setBusy(false);
    if (!d) return;
    setSenders((list) => [...(list ?? []), d.sender]);
    setName('');
    setLocal('');
    onChange(d.sender.id);
    setOpen(false);
  }

  async function remove(s: EmailSender) {
    if (!window.confirm(t('confirmRemove', { address: addressOf(s) }))) return;
    if (!(await api(`/api/account/email-domain/senders?id=${s.id}`, 'DELETE'))) return;
    setSenders((list) => (list ?? []).filter((x) => x.id !== s.id));
    if (s.id === value) onChange('');
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={<button type="button" disabled={disabled} aria-label={label} className="border-input bg-background hover:bg-muted flex h-9 w-full items-center justify-between gap-2 rounded-md border px-3 text-left text-sm disabled:opacity-50" />}
      >
        <span className={cn('min-w-0 truncate', !chosen && 'text-muted-foreground')}>{chosen ? `${chosen.name} <${addressOf(chosen)}>` : t('choose')}</span>
        <ChevronsUpDown className="text-muted-foreground size-4 shrink-0" />
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 p-0">
        {canEditSettings ? (
          ready.length === 0 ? (
            <p className="border-border border-b p-3 text-xs">
              {t('noDomain')}{' '}
              <Link href="/settings?tab=email" className="text-primary underline">{t('openSettings')}</Link>
            </p>
          ) : (
            <div className="border-border space-y-1.5 border-b p-2">
              <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={t('name')} maxLength={80} className="h-8 text-sm" />
              <div className="flex items-center gap-1.5">
                <Input value={local} onChange={(e) => setLocal(e.target.value)} placeholder={t('address')} maxLength={64} className="h-8 min-w-0 flex-1 text-sm" onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), void add())} />
                <span className="text-muted-foreground text-sm">@</span>
                <select value={pickedDomain?.id ?? ''} onChange={(e) => setDomainId(e.target.value)} aria-label={t('domain')} className="border-input bg-background h-8 min-w-0 flex-1 rounded-md border px-1.5 text-sm">
                  {ready.map((d) => <option key={d.id} value={d.id}>{d.domain}</option>)}
                </select>
                <Button type="button" size="icon-sm" variant="ghost" disabled={busy || !name.trim() || !local.trim()} onClick={() => void add()} aria-label={t('add')} title={t('add')}>
                  {busy ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />}
                </Button>
              </div>
            </div>
          )
        ) : null}
        <div className="max-h-64 overflow-y-auto py-1">
          <button type="button" onClick={() => (onChange(''), setOpen(false))} className="hover:bg-muted flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm">
            <Check className={cn('size-4 shrink-0', value ? 'opacity-0' : 'text-primary')} />
            <span className="text-muted-foreground">{t('choose')}</span>
          </button>
          {senders === null ? (
            <div className="flex justify-center p-3"><Loader2 className="text-muted-foreground size-4 animate-spin" /></div>
          ) : senders.length === 0 ? (
            <p className="text-muted-foreground px-3 py-3 text-center text-xs">{t('none')}</p>
          ) : (
            senders.map((s) => {
              const ok = domains.find((d) => d.id === s.domain_id)?.sending_allowed;
              return (
                <div key={s.id} className="hover:bg-muted group/row flex items-center">
                  <button type="button" disabled={!ok} onClick={() => (onChange(s.id), setOpen(false))} className="flex min-w-0 flex-1 items-center gap-2 px-3 py-1.5 text-left text-sm disabled:opacity-50">
                    <Check className={cn('size-4 shrink-0', value === s.id ? 'text-primary' : 'opacity-0')} />
                    <span className="min-w-0 truncate">{s.name} <span className="text-muted-foreground">&lt;{addressOf(s)}&gt;</span></span>
                  </button>
                  {canEditSettings ? (
                    <button type="button" onClick={() => void remove(s)} aria-label={t('remove', { address: addressOf(s) })} title={t('remove', { address: addressOf(s) })} className="text-muted-foreground hover:text-destructive mr-2 rounded p-1 opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100">
                      <X className="size-3.5" />
                    </button>
                  ) : null}
                </div>
              );
            })
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
