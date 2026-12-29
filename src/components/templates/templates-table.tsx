'use client';

import { useCallback, useEffect, useMemo, useState, type RefObject } from 'react';
import { useFormatter, useTranslations } from 'next-intl';
import { Code2, Columns3, Copy, Loader2, Mail, MessageCircle, MessageSquare, Eye, MoreVertical, Pencil, RotateCcw, Search, Tag, Trash2, X } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';

import { CheckFilter } from '@/components/broadcasts/broadcasts-table';
import type { TemplateManagerHandle } from '@/components/settings/template-manager';
import { STATUS_DOT } from '@/components/templates/status-dot';
import { cachedTemplates, fetchTemplates } from '@/components/templates/template-lists';
import { TemplatesTableSkeleton } from '@/components/templates/editor-skeleton';
import { UseViaApi, usableViaApi } from '@/components/templates/use-via-api';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useAuth } from '@/hooks/use-auth';
import { connectionName, useWhatsAppConnections } from '@/hooks/use-whatsapp-connections';
import { templateStatusConfig } from '@/lib/template-status';
import type { EmailTemplateSummary } from '@/lib/templates/email-templates';
import {
  appliesTo, bulkCounts, columnPrefsKey, COLUMN_IDS, distinctValues, filterTemplateRows, fromEmail, fromSms, fromWhatsApp, hasTemplateFilters, MAX_BULK_DUPLICATES,
  NO_TEMPLATE_FILTERS, paginate, parseColumnPrefs, sortRows, templateFilterCount, TEMPLATE_CHANNELS, type BulkAction, type ColumnId, type DatePreset, type TemplateChannel, type TemplateFilters, type TemplateRow,
} from '@/lib/templates/rows';
import type { SmsTemplate } from '@/lib/templates/sms-templates';
import type { TemplateCategory } from '@/lib/templates/categories';
import { cn } from '@/lib/utils';
import type { MessageTemplate } from '@/types';

const PAGE_SIZE = 25;
const DATE_PRESETS: DatePreset[] = ['any', 'today', '7d', '30d', '90d', 'custom'];
const CHANNEL_ICON = { whatsapp: MessageCircle, email: Mail, sms: MessageSquare } as const;
const CHANNEL_TONE: Record<TemplateChannel, string> = { whatsapp: 'text-[#25D366]', email: 'text-blue-500', sms: 'text-violet-500' };

/** Every template of the workspace in one table: search, filters, columns, and actions on one or many. */
export function TemplatesTable({
  whatsapp, whatsappOn, emailOn, smsOn, onSmsUnavailable, handle, reloadSignal, actions,
}: {
  /** The WhatsApp templates (loaded by the dialogs' component), null while loading. */
  whatsapp: MessageTemplate[] | null;
  whatsappOn: boolean;
  emailOn: boolean;
  smsOn: boolean;
  onSmsUnavailable: () => void;
  handle: RefObject<TemplateManagerHandle | null>;
  /** Bumped by the page to reload email and SMS after something changed. */
  reloadSignal: number;
  /** The page's buttons (sync, create), at the end of the toolbar row. */
  actions?: React.ReactNode;
}) {
  const t = useTranslations('TemplatesHub');
  const tl = useTranslations('Broadcasts.list');
  const tw = useTranslations('Settings.templates');
  const format = useFormatter();
  const router = useRouter();
  const { accountId, canEditSettings } = useAuth();
  const { connections: waNumbers, multiple: hasManyNumbers } = useWhatsAppConnections();

  // What we saw last time shows at once; the fresh copy replaces it when it arrives.
  const [emails, setEmails] = useState<EmailTemplateSummary[] | null>(() => cachedTemplates<EmailTemplateSummary>(accountId, 'email'));
  const [smsList, setSmsList] = useState<SmsTemplate[] | null>(() => cachedTemplates<SmsTemplate>(accountId, 'sms'));
  const [refreshing, setRefreshing] = useState(0);
  const [filters, setFilters] = useState<TemplateFilters>(NO_TEMPLATE_FILTERS);
  const [page, setPage] = useState(0);
  const [hidden, setHidden] = useState<ColumnId[]>(() => parseColumnPrefs(null));
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirm, setConfirm] = useState<{ rows: TemplateRow[] } | null>(null);
  const [apiFor, setApiFor] = useState<TemplateRow | null>(null);
  const [working, setWorking] = useState<BulkAction | null>(null);
  const set = (patch: Partial<TemplateFilters>) => (setFilters((f) => ({ ...f, ...patch })), setPage(0));

  // ---- loading (email and SMS here; WhatsApp comes from the dialogs' component). The two load independently.
  const load = useCallback(() => {
    if (!accountId) return;
    const run = async <T,>(channel: 'email' | 'sms', set: (rows: T[]) => void, onForbidden?: () => void) => {
      setRefreshing((n) => n + 1);
      const res = await fetchTemplates<T>(accountId, channel);
      setRefreshing((n) => n - 1);
      if (res.ok) return set(res.rows);
      if (res.status === 403) {
        onForbidden?.();
        return set([]);
      }
      toast.error(t('loadFailed'));
      // A failed refresh keeps what was shown; with nothing shown there is just an empty list.
      set(cachedTemplates<T>(accountId, channel) ?? []);
    };
    if (emailOn) void run<EmailTemplateSummary>('email', setEmails);
    if (smsOn) void run<SmsTemplate>('sms', setSmsList, onSmsUnavailable);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accountId, emailOn, smsOn]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load, reloadSignal]);

  // Which columns show is a per-browser choice, like Broadcasts and Contacts.
  useEffect(() => {
    if (!accountId) return;
    try {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setHidden(parseColumnPrefs(window.localStorage.getItem(columnPrefsKey(accountId))));
    } catch {
      /* storage is off: keep the defaults */
    }
  }, [accountId]);
  const toggleColumn = (c: ColumnId, show: boolean) => {
    const next = show ? hidden.filter((h) => h !== c) : [...hidden, c];
    setHidden(next);
    try {
      if (accountId) window.localStorage.setItem(columnPrefsKey(accountId), JSON.stringify({ hidden: next }));
    } catch {
      /* applied for this visit only */
    }
  };
  const shows = (c: ColumnId) => !hidden.includes(c);
  const offered = COLUMN_IDS.filter((c) => c !== 'number' || hasManyNumbers);

  const loading = (whatsappOn && whatsapp === null) || (emailOn && emails === null) || (smsOn && smsList === null);
  const rows = useMemo(() => sortRows([...(whatsappOn ? (whatsapp ?? []).map(fromWhatsApp) : []), ...(emails ?? []).map(fromEmail), ...(smsList ?? []).map(fromSms)]), [whatsapp, whatsappOn, emails, smsList]);
  const filtered = useMemo(() => filterTemplateRows(rows, filters), [rows, filters]);
  const pageData = paginate(filtered, page, PAGE_SIZE);
  const channels = TEMPLATE_CHANNELS.filter((c) => (c === 'whatsapp' ? whatsappOn : c === 'email' ? emailOn : smsOn));
  const numberName = (id: string | null) => (id ? connectionName(waNumbers.find((n) => n.id === id) ?? ({} as never)) : '');

  const categoryLabel = (c: string) => (c === 'transactional' ? t('catTransactional') : c === 'marketing' ? t('catMarketing') : tw.has(`categoryLabels.${c[0]?.toUpperCase()}${c.slice(1)}`) ? tw(`categoryLabels.${c[0]!.toUpperCase()}${c.slice(1)}`) : c);
  const statusLabel = (r: TemplateRow) => (r.channel === 'whatsapp' ? (templateStatusConfig[r.status.toUpperCase() as keyof typeof templateStatusConfig]?.label ?? r.status) : t(r.status === 'ready' ? 'statusReady' : r.status === 'review' ? 'statusReview' : 'statusBlocked'));

  // ---- selection
  const live = useMemo(() => rows.filter((r) => selected.has(r.key)), [rows, selected]);
  const counts = bulkCounts(live);
  const pageKeys = pageData.rows.map((r) => r.key);
  const allOnPage = pageKeys.length > 0 && pageKeys.every((k) => selected.has(k));
  const someOnPage = pageKeys.some((k) => selected.has(k));
  const toggle = (key: string, on: boolean) => setSelected((s) => { const n = new Set(s); if (on) n.add(key); else n.delete(key); return n; });
  const togglePage = (on: boolean) => setSelected((s) => { const n = new Set(s); for (const k of pageKeys) { if (on) n.add(k); else n.delete(k); } return n; });

  // ---- actions
  const api = async (url: string, method: string, body?: unknown): Promise<{ ok: boolean; status: number; data: Record<string, unknown> | null }> => {
    try {
      const r = await fetch(url, { method, headers: body ? { 'content-type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined });
      return { ok: r.ok, status: r.status, data: (await r.json().catch(() => null)) as Record<string, unknown> | null };
    } catch {
      return { ok: false, status: 0, data: null };
    }
  };
  const refresh = () => { handle.current?.reload(); load(); };
  const summary = (parts: [string, number][], failed: number) => {
    const text = [...parts.filter(([, n]) => n > 0).map(([l, n]) => `${l}: ${n}`), ...(failed ? [`${t('bulkFailed')}: ${failed}`] : [])].join(' · ');
    (failed ? toast.error : toast.success)(text || t('actionFailed'));
  };

  async function bulkDuplicate() {
    const targets = live.filter((r) => appliesTo('duplicate', r));
    const doing = targets.slice(0, MAX_BULK_DUPLICATES);
    setWorking('duplicate');
    let done = 0, failed = 0, limit = false;
    for (const r of doing) {
      const res = await api(`/api/templates/${r.channel}/duplicate`, 'POST', { id: r.id });
      if (res.ok) done += 1;
      else if (res.data?.error === 'limit') { limit = true; break; } else failed += 1;
    }
    setWorking(null);
    summary([[t('bulkDuplicated'), done], [t('bulkSkipped'), live.length - done - failed]], failed);
    if (limit) toast.error(t('bulkLimit'));
    setSelected(new Set());
    refresh();
  }

  async function bulkCategory(category: TemplateCategory) {
    setWorking('category');
    let done = 0, failed = 0;
    for (const channel of ['email', 'sms'] as const) {
      const ids = live.filter((r) => r.channel === channel).map((r) => r.id);
      if (!ids.length) continue;
      const res = await api('/api/templates/category', 'POST', { channel, ids, category });
      if (res.ok) done += Number(res.data?.updated ?? 0); else failed += ids.length;
    }
    setWorking(null);
    summary([[t('bulkCategorised'), done], [t('bulkSkipped'), live.length - done - failed]], failed);
    setSelected(new Set());
    refresh();
  }

  async function bulkRetry() {
    const targets = live.filter((r) => appliesTo('retry', r));
    setWorking('retry');
    let done = 0, failed = 0;
    for (const r of targets) {
      if ((await api(`/api/whatsapp/templates/${r.id}/retry`, 'POST')).ok) done += 1; else failed += 1;
    }
    setWorking(null);
    summary([[t('bulkRetried'), done], [t('bulkSkipped'), live.length - targets.length]], failed);
    setSelected(new Set());
    refresh();
  }

  async function runDelete(targets: TemplateRow[]) {
    setConfirm(null);
    setWorking('delete');
    let done = 0, failed = 0;
    for (const r of targets) {
      const url = r.channel === 'whatsapp' ? `/api/whatsapp/templates/${r.id}` : `/api/templates/${r.channel}?id=${r.id}`;
      if ((await api(url, 'DELETE')).ok) done += 1; else failed += 1;
    }
    setWorking(null);
    summary([[t('bulkDeleted'), done]], failed);
    setSelected((s) => { const n = new Set(s); targets.forEach((r) => n.delete(r.key)); return n; });
    refresh();
  }

  async function duplicateOne(r: TemplateRow) {
    const res = await api(`/api/templates/${r.channel}/duplicate`, 'POST', { id: r.id });
    if (res.ok) { toast.success(t('bulkDuplicated')); refresh(); } else toast.error(res.data?.error === 'limit' ? t('bulkLimit') : t('actionFailed'));
  }

  function open(r: TemplateRow) {
    if (r.href) return router.push(r.href);
    if (r.wa?.edit === 'draft') return handle.current?.openEditDraft(r.id);
    if (r.wa?.edit) return handle.current?.openEdit(r.id);
  }
  const canOpen = (r: TemplateRow) => Boolean(r.href || r.wa?.edit);

  const active = hasTemplateFilters(filters);
  const bulkBusy = working !== null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {live.length > 0 && canEditSettings ? (
          <div className="bg-primary/5 flex min-w-0 flex-1 flex-wrap items-center gap-2 rounded-xl border px-3 py-2">
            <span className="text-sm font-medium">{t('selectedCount', { count: live.length })}</span>
            <Button variant="outline" size="sm" disabled={bulkBusy || counts.duplicate === 0} onClick={() => void bulkDuplicate()}><Copy className="size-4" /> {t('duplicate')}{counts.duplicate ? ` (${counts.duplicate})` : ''}</Button>
            <DropdownMenu>
              <DropdownMenuTrigger disabled={bulkBusy || counts.category === 0} className="hover:bg-muted inline-flex h-7 items-center gap-1 rounded-lg border px-2.5 text-sm outline-none disabled:opacity-50"><Tag className="size-4" /> {t('catLabel')}{counts.category ? ` (${counts.category})` : ''}</DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                <DropdownMenuItem onClick={() => void bulkCategory('transactional')}>{t('catTransactional')}</DropdownMenuItem>
                <DropdownMenuItem onClick={() => void bulkCategory('marketing')}>{t('catMarketing')}</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <Button variant="outline" size="sm" disabled={bulkBusy || counts.retry === 0} onClick={() => void bulkRetry()}><RotateCcw className="size-4" /> {t('bulkRetry')}{counts.retry ? ` (${counts.retry})` : ''}</Button>
            <Button variant="outline" size="sm" disabled={bulkBusy} onClick={() => setConfirm({ rows: live })} className="text-destructive"><Trash2 className="size-4" /> {t('delete')} ({counts.delete})</Button>
            {bulkBusy ? <Loader2 className="text-muted-foreground size-4 animate-spin" /> : null}
            <Button variant="ghost" size="sm" disabled={bulkBusy} onClick={() => setSelected(new Set())} className="text-muted-foreground ml-auto"><X className="size-4" /> {t('bulkClear')}</Button>
          </div>
        ) : (
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
            <div className="relative min-w-48 max-w-sm flex-1">
              <Search className="text-muted-foreground absolute top-1/2 left-2.5 size-4 -translate-y-1/2" />
              <Input value={filters.search} onChange={(e) => set({ search: e.target.value })} placeholder={t('search')} aria-label={t('search')} className="bg-card border-border pl-8" />
            </div>
            {channels.length > 1 && <CheckFilter label={tl('filterChannel')} value={filters.channels} onChange={(c) => set({ channels: c })} options={channels.map((c) => ({ value: c, label: tl(`channel_${c}`) }))} />}
            <CheckFilter label={t('filterCategory')} value={filters.categories} onChange={(categories) => set({ categories })} options={distinctValues(rows, (r) => r.category).map((c) => ({ value: c, label: categoryLabel(c) }))} />
            <CheckFilter label={tl('filterStatus')} value={filters.statuses} onChange={(statuses) => set({ statuses })} options={distinctValues(rows, (r) => r.status).map((s) => ({ value: s, label: statusLabel(rows.find((r) => r.status === s)!) }))} />
            <Popover>
              <PopoverTrigger render={<Button variant="outline" className="border-border text-muted-foreground hover:bg-muted shrink-0" />}>
                {tl('filterDate')}
                {filters.date !== 'any' && <span className="bg-primary text-primary-foreground ml-1 inline-flex items-center justify-center rounded-full px-1.5 text-[10px] font-semibold">1</span>}
              </PopoverTrigger>
              <PopoverContent align="start" className="w-64 p-1">
                {DATE_PRESETS.map((d) => (
                  <button key={d} type="button" onClick={() => set({ date: d })} className={cn('hover:bg-muted block w-full rounded-md px-3 py-1.5 text-left text-sm', filters.date === d && 'text-primary font-medium')}>{tl(`date_${d}`)}</button>
                ))}
                {filters.date === 'custom' && (
                  <div className="flex items-center gap-2 px-3 pt-2 pb-2">
                    <Input type="date" aria-label={tl('dateFrom')} value={filters.from} onChange={(e) => set({ from: e.target.value })} className="h-8 px-2 text-xs" />
                    <span className="text-muted-foreground text-xs">-</span>
                    <Input type="date" aria-label={tl('dateTo')} value={filters.to} onChange={(e) => set({ to: e.target.value })} className="h-8 px-2 text-xs" />
                  </div>
                )}
              </PopoverContent>
            </Popover>
            {active && (
              <Button variant="ghost" size="sm" onClick={() => set({ ...NO_TEMPLATE_FILTERS })} className="text-muted-foreground"><X className="size-4" /> {tl('clear', { count: templateFilterCount(filters) })}</Button>
            )}
            <Popover>
              <PopoverTrigger render={<Button variant="outline" size="icon" className="border-border text-muted-foreground hover:bg-muted ml-auto shrink-0" aria-label={tl('columns')} title={tl('columns')} />}>
                <Columns3 className="size-4" />
              </PopoverTrigger>
              <PopoverContent align="end" className="w-56 p-0">
                <div className="border-border text-popover-foreground border-b px-3 py-2 text-sm font-medium">{tl('columns')}</div>
                <div className="py-1">
                  {offered.map((c) => (
                    <label key={c} className="hover:bg-muted flex cursor-pointer items-center gap-2 px-3 py-1.5 text-sm">
                      <Checkbox checked={shows(c)} onCheckedChange={(on) => toggleColumn(c, Boolean(on))} />
                      {t(`col_${c}`)}
                    </label>
                  ))}
                </div>
              </PopoverContent>
            </Popover>
          </div>
        )}
        {refreshing > 0 && rows.length > 0 ? <Loader2 aria-label={t('updating')} className="text-muted-foreground ml-auto size-4 animate-spin" /> : null}
        {actions ? <div className={cn('flex items-center gap-2', refreshing > 0 && rows.length > 0 ? '' : 'ml-auto')}>{actions}</div> : null}
      </div>

      {loading && rows.length === 0 ? (
        <TemplatesTableSkeleton />
      ) : rows.length === 0 ? (
        <div className="rounded-xl border border-dashed p-10 text-center">
          <p className="text-sm font-medium">{t('emptyAll')}</p>
          <p className="text-muted-foreground mt-1 text-xs">{t('emptyAllHint')}</p>
        </div>
      ) : filtered.length === 0 ? (
        <div className="border-border bg-card text-muted-foreground flex h-40 flex-col items-center justify-center gap-2 rounded-xl border text-sm">
          {t('noMatch')}
          <Button variant="outline" size="sm" onClick={() => set({ ...NO_TEMPLATE_FILTERS })}>{tl('clearFilters')}</Button>
        </div>
      ) : (
        <div className="border-border bg-card overflow-x-auto rounded-xl border">
          <Table>
            <TableHeader>
              <TableRow className="border-border hover:bg-transparent">
                {canEditSettings && <TableHead className="w-10"><Checkbox aria-label={t('selectPage')} checked={allOnPage} indeterminate={!allOnPage && someOnPage} onCheckedChange={(on) => togglePage(Boolean(on))} /></TableHead>}
                <TableHead className="text-muted-foreground">{tl('col_name')}</TableHead>
                {shows('channel') && <TableHead className="text-muted-foreground">{tl('col_channel')}</TableHead>}
                {shows('category') && <TableHead className="text-muted-foreground">{t('col_category')}</TableHead>}
                {shows('preview') && <TableHead className="text-muted-foreground hidden md:table-cell">{t('col_preview')}</TableHead>}
                {shows('status') && <TableHead className="text-muted-foreground">{tl('col_status')}</TableHead>}
                {shows('language') && <TableHead className="text-muted-foreground hidden sm:table-cell">{t('col_language')}</TableHead>}
                {shows('number') && hasManyNumbers && <TableHead className="text-muted-foreground hidden sm:table-cell">{t('col_number')}</TableHead>}
                {shows('updated') && <TableHead className="text-muted-foreground hidden sm:table-cell">{t('col_updated')}</TableHead>}
                {canEditSettings && <TableHead className="w-10" />}
              </TableRow>
            </TableHeader>
            <TableBody>
              {pageData.rows.map((r) => {
                const Icon = CHANNEL_ICON[r.channel];
                const wa = r.channel === 'whatsapp' ? templateStatusConfig[r.status.toUpperCase() as keyof typeof templateStatusConfig] : null;
                return (
                  <TableRow key={r.key} data-state={selected.has(r.key) ? 'selected' : undefined} className={cn('border-border hover:bg-muted/50', canOpen(r) && 'cursor-pointer')} onClick={canOpen(r) ? () => open(r) : undefined}>
                    {canEditSettings && (
                      <TableCell className="w-10" onClick={(e) => e.stopPropagation()}>
                        <Checkbox aria-label={t('selectRow', { name: r.name })} checked={selected.has(r.key)} onCheckedChange={(on) => toggle(r.key, Boolean(on))} />
                      </TableCell>
                    )}
                    <TableCell className="max-w-64 truncate font-medium">{r.name}</TableCell>
                    {shows('channel') && (
                      <TableCell>
                        <span className="inline-flex items-center gap-1.5 text-sm"><Icon className={cn('size-4', CHANNEL_TONE[r.channel])} aria-hidden />{tl(`channel_${r.channel}`)}</span>
                      </TableCell>
                    )}
                    {shows('category') && <TableCell className="text-muted-foreground">{categoryLabel(r.category)}</TableCell>}
                    {shows('preview') && <TableCell className="text-muted-foreground hidden max-w-80 truncate md:table-cell" title={r.preview}>{r.preview || '-'}</TableCell>}
                    {shows('status') && (
                      <TableCell>
                        {wa ? (
                          <span className={cn('inline-flex rounded-full border px-2 py-0.5 text-xs font-medium', wa.classes)}>{wa.label}</span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 text-sm"><span className={cn('inline-block size-2 rounded-full', STATUS_DOT[r.status as keyof typeof STATUS_DOT])} />{statusLabel(r)}</span>
                        )}
                      </TableCell>
                    )}
                    {shows('language') && <TableCell className="text-muted-foreground hidden uppercase sm:table-cell">{r.language || '-'}</TableCell>}
                    {shows('number') && hasManyNumbers && <TableCell className="text-muted-foreground hidden sm:table-cell">{numberName(r.numberId) || '-'}</TableCell>}
                    {shows('updated') && <TableCell className="text-muted-foreground hidden whitespace-nowrap sm:table-cell">{format.dateTime(new Date(r.updatedAt), { dateStyle: 'medium' })}</TableCell>}
                    {canEditSettings && (
                      <TableCell className="w-10" onClick={(e) => e.stopPropagation()}>
                        <DropdownMenu>
                          <DropdownMenuTrigger aria-label={t('edit')} className="hover:bg-muted inline-flex size-8 items-center justify-center rounded-lg outline-none"><MoreVertical className="size-4" /></DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            {canOpen(r) && (
                              <DropdownMenuItem onClick={() => open(r)}>
                                {r.wa?.edit === 'resubmit' ? <RotateCcw className="size-4" /> : r.wa?.edit === 'view' ? <Eye className="size-4" /> : <Pencil className="size-4" />} {r.wa?.edit === 'resubmit' ? tw('resubmit') : r.wa?.edit === 'view' ? tw('view') : t('edit')}
                              </DropdownMenuItem>
                            )}
                            {r.wa?.retry && <DropdownMenuItem onClick={() => handle.current?.retry(r.id)}><RotateCcw className="size-4" /> {tw('retry')}</DropdownMenuItem>}
                            {usableViaApi(r) && <DropdownMenuItem onClick={() => setApiFor(r)}><Code2 className="size-4" /> {t('useViaApi')}</DropdownMenuItem>}
                            {appliesTo('duplicate', r) && <DropdownMenuItem onClick={() => void duplicateOne(r)}><Copy className="size-4" /> {t('duplicate')}</DropdownMenuItem>}
                            <DropdownMenuItem className="text-destructive" onClick={() => (r.channel === 'whatsapp' ? handle.current?.askDelete(r.id) : setConfirm({ rows: [r] }))}><Trash2 className="size-4" /> {t('delete')}</DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </TableCell>
                    )}
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}

      {pageData.pages > 1 && (
        <div className="flex items-center justify-end gap-2 text-sm">
          <span className="text-muted-foreground">{tl('pageOf', { page: pageData.page + 1, pages: pageData.pages })}</span>
          <Button variant="outline" size="sm" disabled={pageData.page === 0} onClick={() => setPage(pageData.page - 1)}>{tl('prev')}</Button>
          <Button variant="outline" size="sm" disabled={pageData.page >= pageData.pages - 1} onClick={() => setPage(pageData.page + 1)}>{tl('next')}</Button>
        </div>
      )}

      <UseViaApi open={apiFor !== null} onOpenChange={(o) => !o && setApiFor(null)} template={apiFor ? { channel: apiFor.channel, id: apiFor.id, name: apiFor.name, language: apiFor.language, body: apiFor.preview } : null} />

      <Dialog open={confirm !== null} onOpenChange={(o) => !o && setConfirm(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{confirm && confirm.rows.length === 1 ? t('confirmDelete', { name: confirm.rows[0]!.name }) : t('bulkDeleteTitle', { count: confirm?.rows.length ?? 0 })}</DialogTitle>
            <DialogDescription>{confirm?.rows.some((r) => r.channel === 'whatsapp') ? t('bulkDeleteBodyWhatsapp') : t('bulkDeleteBody')}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirm(null)}>{t('bulkCancel')}</Button>
            <Button variant="destructive" onClick={() => confirm && void runDelete(confirm.rows)}>{t('delete')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
