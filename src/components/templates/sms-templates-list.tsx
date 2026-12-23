'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useFormatter, useTranslations } from 'next-intl';
import { Copy, Loader2, MoreVertical, Pencil, Search, Trash2 } from 'lucide-react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { useAuth } from '@/hooks/use-auth';
import type { SmsTemplate } from '@/lib/templates/sms-templates';
import { cn } from '@/lib/utils';

type StatusFilter = 'all' | 'ready' | 'review' | 'blocked';

export const STATUS_DOT: Record<SmsTemplate['status'], string> = { ready: 'bg-emerald-500', review: 'bg-amber-500', blocked: 'bg-red-500' };

/** SMS templates: search, filter by status, edit, duplicate, delete. */
export function SmsTemplatesList({ onUnavailable }: { onUnavailable: () => void }) {
  const t = useTranslations('TemplatesHub');
  const format = useFormatter();
  const { canEditSettings } = useAuth();
  const [templates, setTemplates] = useState<SmsTemplate[] | null>(null);
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<StatusFilter>('all');
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void fetch('/api/templates/sms', { cache: 'no-store' })
      .then(async (r) => {
        if (r.status === 403) return onUnavailable();
        if (!r.ok) throw new Error(String(r.status));
        const d = (await r.json()) as { templates: SmsTemplate[] };
        if (!cancelled) setTemplates(d.templates);
      })
      .catch(() => {
        if (!cancelled) {
          setTemplates([]);
          toast.error(t('loadFailed'));
        }
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (templates ?? []).filter((x) => (status === 'all' || x.status === status) && (!q || x.name.toLowerCase().includes(q) || x.body.toLowerCase().includes(q)));
  }, [templates, query, status]);

  async function call(path: string, method: string, body?: unknown, id?: string) {
    setBusy(id ?? null);
    try {
      const r = await fetch(path, { method, headers: body ? { 'content-type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined });
      if (!r.ok) throw new Error(String(r.status));
      return (await r.json()) as { template?: SmsTemplate };
    } catch {
      toast.error(t('actionFailed'));
      return null;
    } finally {
      setBusy(null);
    }
  }

  async function duplicate(x: SmsTemplate) {
    const d = await call('/api/templates/sms/duplicate', 'POST', { id: x.id }, x.id);
    if (d?.template) setTemplates((list) => [d.template!, ...(list ?? [])]);
  }

  async function remove(x: SmsTemplate) {
    if (!window.confirm(t('confirmDelete', { name: x.name }))) return;
    if (await call(`/api/templates/sms?id=${x.id}`, 'DELETE', undefined, x.id)) setTemplates((list) => (list ?? []).filter((y) => y.id !== x.id));
  }

  if (!templates) return <Loader2 className="text-muted-foreground size-5 animate-spin" />;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-56 flex-1 sm:max-w-sm">
          <Search className="text-muted-foreground absolute top-1/2 left-3 size-4 -translate-y-1/2" />
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('search')} className="pl-9" aria-label={t('search')} />
        </div>
        <select
          value={status}
          onChange={(e) => setStatus(e.target.value as StatusFilter)}
          aria-label={t('allStatuses')}
          className="border-input bg-background h-9 rounded-md border px-3 text-sm"
        >
          <option value="all">{t('allStatuses')}</option>
          <option value="ready">{t('statusReady')}</option>
          <option value="review">{t('statusReview')}</option>
          <option value="blocked">{t('statusBlocked')}</option>
        </select>
      </div>

      {templates.length === 0 ? (
        <div className="rounded-xl border border-dashed p-10 text-center">
          <p className="text-sm font-medium">{t('empty')}</p>
          <p className="text-muted-foreground mt-1 text-xs">{t('emptyHint')}</p>
        </div>
      ) : shown.length === 0 ? (
        <p className="text-muted-foreground text-sm">{t('noMatch')}</p>
      ) : (
        <ul className="space-y-2">
          {shown.map((x) => (
            <li key={x.id} className="bg-card flex items-center gap-3 rounded-xl border p-4">
              <Link href={`/message-templates/sms/${x.id}`} className="min-w-0 flex-1">
                <p className="truncate font-medium">{x.name}</p>
                <p className="text-muted-foreground truncate text-xs">{x.body}</p>
                <p className="text-muted-foreground mt-1 flex items-center gap-2 text-xs">
                  <span className={cn('inline-block size-2 rounded-full', STATUS_DOT[x.status])} />
                  {t(x.status === 'ready' ? 'statusReady' : x.status === 'review' ? 'statusReview' : 'statusBlocked')}
                  <span>·</span>
                  {t('lastEdited', { date: format.dateTime(new Date(x.updated_at), { dateStyle: 'medium', timeStyle: 'short' }) })}
                </p>
              </Link>
              {canEditSettings && (
                <div className="flex items-center gap-1">
                  {busy === x.id && <Loader2 className="text-muted-foreground size-4 animate-spin" />}
                  <Link href={`/message-templates/sms/${x.id}`} aria-label={t('edit')}>
                    <Button variant="ghost" size="icon" tabIndex={-1}>
                      <Pencil className="size-4" />
                    </Button>
                  </Link>
                  <DropdownMenu>
                    <DropdownMenuTrigger aria-label={t('edit')} className="hover:bg-muted inline-flex size-8 items-center justify-center rounded-lg outline-none">
                      <MoreVertical className="size-4" />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onClick={() => void duplicate(x)}>
                        <Copy className="size-4" /> {t('duplicate')}
                      </DropdownMenuItem>
                      <DropdownMenuItem onClick={() => void remove(x)} className="text-destructive">
                        <Trash2 className="size-4" /> {t('delete')}
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
