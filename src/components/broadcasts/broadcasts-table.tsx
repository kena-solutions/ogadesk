'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useFormatter, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { Columns3, Mail, MessageCircle, MessageSquare, Plus, Radio, Search, X } from 'lucide-react';
import { toast } from 'sonner';

import { useBroadcastChannels } from '@/components/broadcasts/new-broadcast';
import { useRuleSentence, useSendTime } from '@/components/broadcasts/rule-sentence';
import { ScheduleActions } from '@/components/broadcasts/row-actions';
import { scheduleRequest, useScheduleError } from '@/components/broadcasts/schedule-api';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { GatedButton } from '@/components/ui/gated-button';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Switch } from '@/components/ui/switch';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useAuth } from '@/hooks/use-auth';
import { useCan } from '@/hooks/use-can';
import { useFeatureGate } from '@/hooks/use-feature-gate';
import {
  columnPrefsKey, COLUMN_IDS, distinct, filterCount, filterRows, hasFilters, NO_FILTERS, paginate, parseColumnPrefs,
  ROW_CHANNELS, ROW_TYPES, type BroadcastRow, type ColumnId, type DatePreset, type RowChannel, type RowFilters, type RowType,
} from '@/lib/broadcasts/rows';
import { cn } from '@/lib/utils';

const PAGE_SIZE = 25;
const DATE_PRESETS: DatePreset[] = ['any', 'today', '7d', '30d', '90d', 'custom'];
const CHANNEL_ICON = { whatsapp: MessageCircle, email: Mail, sms: MessageSquare } as const;
const CHANNEL_TONE: Record<RowChannel, string> = { whatsapp: 'text-[#25D366]', email: 'text-blue-500', sms: 'text-violet-500' };
const STATUS_CLASS: Record<string, string> = {
  draft: 'bg-slate-500/10 text-muted-foreground border-slate-500/20',
  scheduled: 'bg-blue-500/10 text-blue-400 border-blue-500/20',
  sending: 'bg-yellow-500/10 text-yellow-500 border-yellow-500/20',
  sent: 'bg-primary/10 text-primary border-primary/20',
  failed: 'bg-red-500/10 text-red-400 border-red-500/20',
  cancelled: 'bg-slate-500/10 text-muted-foreground border-slate-500/20',
  active: 'bg-primary/10 text-primary border-primary/20',
  paused: 'bg-yellow-500/10 text-yellow-500 border-yellow-500/20',
  ended: 'bg-slate-500/10 text-muted-foreground border-slate-500/20',
};

function percent(n: number, d: number): number {
  return d ? Math.round((n / d) * 100) : 0;
}

function RateCell({ value, total, color, note }: { value: number; total: number; color: string; note?: string }) {
  const pct = percent(value, total);
  return (
    <div className="flex items-center gap-2">
      <span className="text-muted-foreground w-10 text-right text-xs tabular-nums">{pct}%</span>
      <div className="bg-muted h-1.5 w-20 overflow-hidden rounded-full">
        <div className={`h-1.5 rounded-full ${color}`} style={{ width: `${pct}%` }} />
      </div>
      {note ? <span className="text-muted-foreground text-xs">{note}</span> : null}
    </div>
  );
}

/** A "Channel ▾" style button that opens a checkbox list. */
export function CheckFilter<T extends string>({ label, options, value, onChange }: { label: string; options: { value: T; label: string }[]; value: T[]; onChange: (v: T[]) => void }) {
  return (
    <Popover>
      <PopoverTrigger render={<Button variant="outline" className="border-border text-muted-foreground hover:bg-muted shrink-0" />}>
        {label}
        {value.length > 0 && <span className="bg-primary text-primary-foreground ml-1 inline-flex items-center justify-center rounded-full px-1.5 text-[10px] font-semibold">{value.length}</span>}
      </PopoverTrigger>
      <PopoverContent align="start" className="w-60 p-0">
        <div className="max-h-72 overflow-y-auto py-1">
          {options.map((o) => (
            <label key={o.value} className="hover:bg-muted flex cursor-pointer items-center gap-2 px-3 py-1.5 text-sm">
              <Checkbox checked={value.includes(o.value)} onCheckedChange={(on) => onChange(on ? [...value, o.value] : value.filter((v) => v !== o.value))} />
              <span className="truncate">{o.label}</span>
            </label>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}

export interface BroadcastsTableProps {
  rows: BroadcastRow[];
  /** Initial filters (from old ?tab= and ?channel= links). */
  initialFilters: RowFilters;
  /** Names of the custom date fields repeating rules use, by field id. */
  fieldNames: Record<string, string>;
  onChanged: () => void;
  onNew: () => void;
  /** Shown above the table, e.g. the SMS credits bar. */
  banner?: (filters: RowFilters) => ReactNode;
}

export function BroadcastsTable({ rows, initialFilters, fieldNames, onChanged, onNew, banner }: BroadcastsTableProps) {
  const t = useTranslations('Broadcasts.list');
  const tGate = useTranslations('GatedButton');
  const tp = useTranslations('Broadcasts.page');
  const ts = useTranslations('Broadcasts.schedule');
  const format = useFormatter();
  const router = useRouter();
  const { accountId, accountTimezone } = useAuth();
  const canSend = useCan('send-messages');
  const sendTime = useSendTime(accountTimezone);
  const sentence = useRuleSentence();
  const showError = useScheduleError();

  const [filters, setFilters] = useState<RowFilters>(initialFilters);
  const [page, setPage] = useState(0);
  const [hidden, setHidden] = useState<ColumnId[]>([]);
  const set = (patch: Partial<RowFilters>) => {
    setFilters((f) => ({ ...f, ...patch }));
    setPage(0);
  };

  // Which columns show is a per-browser choice, like in Contacts. Every column shows by default.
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
      /* not saved, still applied for this visit */
    }
  };
  const shows = (c: ColumnId) => !hidden.includes(c);

  // Channel and Type filters offer what this workspace can send (plus anything already in the list), so they show even
  // before the second kind of campaign exists.
  const { channels: sendable } = useBroadcastChannels();
  const gate = useFeatureGate();
  const present = useMemo(
    () => ({
      channels: ROW_CHANNELS.filter((c) => sendable.includes(c) || rows.some((r) => r.channel === c)),
      types: ROW_TYPES.filter((c) => c === 'now' || (c === 'later' && gate('action.scheduleBroadcast')) || (c === 'repeating' && (gate('action.recurringBroadcast') || gate('action.recurringEmailCampaign') || gate('action.recurringSmsCampaign'))) || rows.some((r) => r.type === c)),
      statuses: distinct(rows, (r) => r.status),
      templates: distinct(rows, (r) => r.template),
    }),
    [rows, sendable, gate],
  );
  const filtered = useMemo(() => filterRows(rows, filters), [rows, filters]);
  const pageData = paginate(filtered, page, PAGE_SIZE);
  const active = hasFilters(filters);

  async function toggleRepeat(id: string, on: boolean) {
    try {
      await scheduleRequest(`/api/broadcasts/repeats/${id}`, 'PATCH', { action: on ? 'resume' : 'pause' });
      toast.success(ts(on ? 'toastResumed' : 'toastPaused'));
    } catch (err) {
      showError(err);
    }
    onChanged();
  }

  const whenOf = (r: BroadcastRow) => (r.type === 'now' ? format.dateTime(new Date(r.date), { dateStyle: 'medium' }) : r.status === 'ended' ? ts('ended') : sendTime(r.date));
  const hasActions = pageData.rows.some((r) => r.source === 'repeat' || (r.source === 'broadcast' && r.type === 'later'));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-muted-foreground text-sm">{tp('subtitle')}</p>
        <GatedButton canAct={canSend} gateReason={tGate('reasons.createBroadcasts')} onClick={onNew} className="bg-primary text-primary-foreground hover:bg-primary/90">
          <Plus className="h-4 w-4" />
          {tp('newBroadcast')}
        </GatedButton>
      </div>

      {rows.length === 0 ? (
        <div className="border-border bg-card flex h-64 flex-col items-center justify-center rounded-xl border">
          <Radio className="text-muted-foreground mb-3 h-10 w-10" />
          <p className="text-foreground text-sm font-medium">{tp('noBroadcastsYet')}</p>
          <p className="text-muted-foreground mt-1 text-xs">{tp('createFirst')}</p>
          <GatedButton canAct={canSend} gateReason={tGate('reasons.createBroadcasts')} onClick={onNew} className="bg-primary text-primary-foreground hover:bg-primary/90 mt-4">
            <Plus className="h-4 w-4" />
            {tp('newBroadcast')}
          </GatedButton>
        </div>
      ) : (
        <>
          {banner?.(filters)}
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-full max-w-sm">
              <Search className="text-muted-foreground absolute top-1/2 left-2.5 size-4 -translate-y-1/2" />
              <Input value={filters.search} onChange={(e) => set({ search: e.target.value })} placeholder={t('search')} className="bg-card border-border pl-8" />
            </div>
            {present.channels.length > 1 && (
              <CheckFilter label={t('filterChannel')} value={filters.channels} onChange={(channels) => set({ channels })} options={present.channels.map((c) => ({ value: c, label: t(`channel_${c}`) }))} />
            )}
            {present.types.length > 1 && (
              <CheckFilter<RowType> label={t('filterType')} value={filters.types} onChange={(types) => set({ types })} options={present.types.map((c) => ({ value: c, label: t(`type_${c}`) }))} />
            )}
            <CheckFilter label={t('filterStatus')} value={filters.statuses} onChange={(statuses) => set({ statuses })} options={present.statuses.map((s) => ({ value: s, label: t(`status_${s}`) }))} />
            {present.templates.length > 0 && <CheckFilter label={t('filterTemplate')} value={filters.templates} onChange={(templates) => set({ templates })} options={present.templates.map((s) => ({ value: s, label: s }))} />}

            <Popover>
              <PopoverTrigger render={<Button variant="outline" className="border-border text-muted-foreground hover:bg-muted shrink-0" />}>
                {t('filterDate')}
                {filters.date !== 'any' && <span className="bg-primary text-primary-foreground ml-1 inline-flex items-center justify-center rounded-full px-1.5 text-[10px] font-semibold">1</span>}
              </PopoverTrigger>
              <PopoverContent align="start" className="w-64 p-1">
                {DATE_PRESETS.map((d) => (
                  <button key={d} type="button" onClick={() => set({ date: d })} className={cn('hover:bg-muted block w-full rounded-md px-3 py-1.5 text-left text-sm', filters.date === d && 'text-primary font-medium')}>
                    {t(`date_${d}`)}
                  </button>
                ))}
                {filters.date === 'custom' && (
                  <div className="flex items-center gap-2 px-3 pt-2 pb-2">
                    <Input type="date" aria-label={t('dateFrom')} value={filters.from} onChange={(e) => set({ from: e.target.value })} className="h-8 px-2 text-xs" />
                    <span className="text-muted-foreground text-xs">-</span>
                    <Input type="date" aria-label={t('dateTo')} value={filters.to} onChange={(e) => set({ to: e.target.value })} className="h-8 px-2 text-xs" />
                  </div>
                )}
              </PopoverContent>
            </Popover>

            {active && (
              <Button variant="ghost" size="sm" onClick={() => set({ ...NO_FILTERS })} className="text-muted-foreground">
                <X className="size-4" />
                {t('clear', { count: filterCount(filters) })}
              </Button>
            )}

            <Popover>
              <PopoverTrigger render={<Button variant="outline" size="icon" className="border-border text-muted-foreground hover:bg-muted ml-auto shrink-0" aria-label={t('columns')} title={t('columns')} />}>
                <Columns3 className="size-4" />
              </PopoverTrigger>
              <PopoverContent align="end" className="w-56 p-0">
                <div className="border-border text-popover-foreground border-b px-3 py-2 text-sm font-medium">{t('columns')}</div>
                <div className="py-1">
                  {COLUMN_IDS.map((c) => (
                    <label key={c} className="hover:bg-muted flex cursor-pointer items-center gap-2 px-3 py-1.5 text-sm">
                      <Checkbox checked={shows(c)} onCheckedChange={(on) => toggleColumn(c, Boolean(on))} />
                      {t(`col_${c}`)}
                    </label>
                  ))}
                </div>
              </PopoverContent>
            </Popover>
          </div>

          {filtered.length === 0 ? (
            <div className="border-border bg-card text-muted-foreground flex h-40 flex-col items-center justify-center gap-2 rounded-xl border text-sm">
              {t('noMatch')}
              <Button variant="outline" size="sm" onClick={() => set({ ...NO_FILTERS })}>
                {t('clearFilters')}
              </Button>
            </div>
          ) : (
            <div className="border-border bg-card overflow-x-auto rounded-xl border">
              <Table>
                <TableHeader>
                  <TableRow className="border-border hover:bg-transparent">
                    <TableHead className="text-muted-foreground">{t('col_name')}</TableHead>
                    {shows('channel') && <TableHead className="text-muted-foreground">{t('col_channel')}</TableHead>}
                    {shows('type') && <TableHead className="text-muted-foreground">{t('col_type')}</TableHead>}
                    {shows('template') && <TableHead className="text-muted-foreground hidden md:table-cell">{t('col_template')}</TableHead>}
                    {shows('recipients') && <TableHead className="text-muted-foreground hidden text-right sm:table-cell">{t('col_recipients')}</TableHead>}
                    {shows('delivery') && <TableHead className="text-muted-foreground hidden lg:table-cell">{t('col_delivery')}</TableHead>}
                    {shows('read') && <TableHead className="text-muted-foreground hidden lg:table-cell">{t('col_read')}</TableHead>}
                    {shows('status') && <TableHead className="text-muted-foreground">{t('col_status')}</TableHead>}
                    {shows('date') && <TableHead className="text-muted-foreground hidden sm:table-cell">{t('col_date')}</TableHead>}
                    {hasActions && <TableHead className="w-24" />}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {pageData.rows.map((r) => {
                    const Icon = CHANNEL_ICON[r.channel];
                    const repeat = r.source === 'repeat';
                    return (
                      <TableRow key={r.key} className={cn('border-border hover:bg-muted/50', r.href && 'cursor-pointer')} onClick={r.href ? () => router.push(r.href!) : undefined}>
                        <TableCell className="max-w-64 font-medium">
                          <p className={cn('text-foreground truncate', repeat && r.status !== 'active' && 'opacity-60')}>{r.name}</p>
                          {repeat && r.schedule && (
                            <p className="text-muted-foreground truncate text-xs font-normal">
                              {sentence({ frequency: r.schedule.frequency, weekdays: r.schedule.weekdays, monthDay: r.schedule.month_day, time: r.schedule.send_time, daysBefore: r.schedule.days_before, fieldName: r.schedule.date_field_id ? fieldNames[r.schedule.date_field_id] : undefined })}
                            </p>
                          )}
                        </TableCell>
                        {shows('channel') && (
                          <TableCell>
                            <span className="inline-flex items-center gap-1.5 text-sm">
                              <Icon className={cn('size-4', CHANNEL_TONE[r.channel])} aria-hidden />
                              {t(`channel_${r.channel}`)}
                            </span>
                          </TableCell>
                        )}
                        {shows('type') && <TableCell className="text-muted-foreground">{t(`type_${r.type}`)}</TableCell>}
                        {shows('template') && <TableCell className="text-muted-foreground hidden max-w-48 truncate md:table-cell">{r.template || '-'}</TableCell>}
                        {shows('recipients') && <TableCell className="text-muted-foreground hidden text-right tabular-nums sm:table-cell">{repeat ? '-' : r.recipients}</TableCell>}
                        {shows('delivery') && <TableCell className="hidden lg:table-cell">{repeat ? <span className="text-muted-foreground">-</span> : <RateCell value={r.delivered} total={r.recipients} color="bg-primary" />}</TableCell>}
                        {shows('read') && <TableCell className="hidden lg:table-cell">{r.read === null ? <span className="text-muted-foreground">-</span> : <RateCell value={r.read} total={r.recipients} color="bg-blue-500" note={r.readIsClick ? t('clicked') : undefined} />}</TableCell>}
                        {shows('status') && (
                          <TableCell>
                            <span className={cn('inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs font-medium', STATUS_CLASS[r.status] ?? STATUS_CLASS.draft)}>
                              {r.status === 'sending' && (
                                <span className="relative flex h-1.5 w-1.5">
                                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-yellow-400 opacity-75" />
                                  <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-yellow-400" />
                                </span>
                              )}
                              {t(`status_${r.status}`)}
                            </span>
                          </TableCell>
                        )}
                        {shows('date') && <TableCell className="text-muted-foreground hidden sm:table-cell">{whenOf(r)}</TableCell>}
                        {hasActions && (
                          <TableCell className="w-24" onClick={(e) => e.stopPropagation()}>
                            {canSend && repeat && (
                              <div className="flex items-center justify-end gap-2">
                                <Switch checked={r.status === 'active'} disabled={r.status === 'ended'} onCheckedChange={(on) => void toggleRepeat(r.id, on)} aria-label={ts(r.status === 'active' ? 'pause' : 'resume')} />
                                <ScheduleActions kind="repeat" id={r.id} name={r.name} onDone={onChanged} canSkip={r.status === 'active'} channel={r.channel} />
                              </div>
                            )}
                            {canSend && r.source === 'broadcast' && r.type === 'later' && (
                              <div className="flex justify-end">
                                <ScheduleActions kind="later" id={r.id} name={r.name} onDone={onChanged} />
                              </div>
                            )}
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
              <span className="text-muted-foreground">{t('pageOf', { page: pageData.page + 1, pages: pageData.pages })}</span>
              <Button variant="outline" size="sm" disabled={pageData.page === 0} onClick={() => setPage(pageData.page - 1)}>
                {t('prev')}
              </Button>
              <Button variant="outline" size="sm" disabled={pageData.page >= pageData.pages - 1} onClick={() => setPage(pageData.page + 1)}>
                {t('next')}
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
