'use client';

// Contact panel: one tight row per connected integration. Appointments: [status] date, Payments: [status] amount, with a
// "see more" icon that opens a dialog listing everything (with copy buttons). The "+" in each header runs the action
// (Book now / Send payment link). Nothing is shown for an integration that is not connected.

import { useCallback, useEffect, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { CalendarDays, Check, Copy, CreditCard, ExternalLink, Maximize2, Plus } from 'lucide-react';

import { AppointmentMenu, DeleteAppointmentDialog, EditAppointmentDialog } from '@/components/inbox/appointment-dialogs';
import { ActionDialog, type Connected } from '@/components/inbox/integration-actions';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { providerFor, type InboxAction } from '@/lib/integrations/providers';
import { formatMoney } from '@/lib/integrations/send-details';
import type { AppointmentItem, ContactRecords, PaymentItem } from '@/lib/integrations/contact-records';
import { EMPTY_RECORDS, loadConnected, loadRecords, peekConnected, peekRecords } from '@/lib/integrations/records-cache';

interface ContactLike {
  id: string;
  name?: string | null;
  email?: string | null;
  phone?: string | null;
}

const GOOD = ['Accepted', 'Paid', 'Completed'];
const BAD = ['Declined', 'Cancelled', 'Failed', 'Abandoned'];
const WARN = ['Pending'];
export function statusTone(status: string): string {
  if (GOOD.includes(status)) return 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400';
  if (BAD.includes(status)) return 'bg-red-500/15 text-red-700 dark:text-red-400';
  if (WARN.includes(status)) return 'bg-amber-500/15 text-amber-700 dark:text-amber-400';
  return 'bg-muted text-muted-foreground';
}

function StatusBadge({ status }: { status: string }) {
  const t = useTranslations('IntegrationFilters');
  return <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${statusTone(status)}`}>{t.has(`values.${status}`) ? t(`values.${status}`) : status}</span>;
}

function fmtWhen(iso: string | null, locale: string, timeZone?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  try {
    return new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', ...(timeZone ? { timeZone } : {}) }).format(d);
  } catch {
    return new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(d);
  }
}

function minutesBetween(a: string | null, b: string | null): number | null {
  if (!a || !b) return null;
  const m = Math.round((Date.parse(b) - Date.parse(a)) / 60000);
  return Number.isFinite(m) && m > 0 ? m : null;
}

export function ContactIntegrationRecords({ contact, conversationId }: { contact: ContactLike; conversationId: string | null }) {
  const t = useTranslations('Integrations');
  const locale = useLocale();
  // Start from the cache so the sections show immediately; the fetches below only refresh them.
  const [connected, setConnected] = useState<Connected[]>(() => peekConnected() ?? []);
  const [fetched, setFetched] = useState<{ contactId: string; data: ContactRecords } | null>(null);
  const records: ContactRecords = fetched?.contactId === contact.id ? fetched.data : (peekRecords(contact.id) ?? EMPTY_RECORDS);
  const [run, setRun] = useState<{ integration: Connected; action: InboxAction } | null>(null);
  const [details, setDetails] = useState<'appointments' | 'payments' | null>(null);
  const [editing, setEditing] = useState<AppointmentItem | null>(null);
  const [deleting, setDeleting] = useState<AppointmentItem | null>(null);

  useEffect(() => {
    let cancelled = false;
    loadConnected().then((list) => {
      if (!cancelled) setConnected(list);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // `force` after the person changed something (booked, edited, sent a payment link): skip the cached copy.
  const load = useCallback(
    (force = false) => {
      loadRecords(contact.id, force).then((data) => setFetched({ contactId: contact.id, data }));
    },
    [contact.id],
  );

  useEffect(() => {
    if (connected.length === 0) return;
    load();
  }, [connected.length, load]);

  const sections = connected.flatMap((integration) => {
    const action = providerFor(integration.kind)?.inboxActions.find((a) => a.button);
    if (!action) return [];
    return [{ integration, action, type: integration.kind === 'paystack' ? ('payments' as const) : ('appointments' as const) }];
  });
  if (sections.length === 0) return null;

  return (
    <>
      <div className="border-border my-4 border-t" />
      <div className="space-y-4">
        {sections.map(({ integration, action, type }) => {
          const Icon = type === 'payments' ? CreditCard : CalendarDays;
          const first = type === 'payments' ? records.payments[0] : records.appointments[0];
          return (
            <div key={integration.id}>
              <div className="text-muted-foreground flex items-center justify-between gap-2 px-1 text-xs font-medium tracking-wider uppercase">
                <span className="flex items-center gap-2">
                  <Icon className="h-3 w-3" />
                  {t(`inbox.${type}`)}
                </span>
                <Tooltip>
                  <TooltipTrigger render={<Button variant="ghost" size="icon-xs" aria-label={t(`inbox.actions.${action.key}`)} onClick={() => setRun({ integration, action })} />}>
                    <Plus className="size-3.5" />
                  </TooltipTrigger>
                  <TooltipContent>{t(`inbox.actions.${action.key}`)}</TooltipContent>
                </Tooltip>
              </div>
              {first ? (
                <div className="mt-1.5 flex items-center gap-2 px-1">
                  <StatusBadge status={first.status} />
                  <span className="min-w-0 flex-1 truncate text-sm">
                    {type === 'payments' ? formatMoney((first as PaymentItem).amount, (first as PaymentItem).currency || 'NGN', locale) : fmtWhen((first as AppointmentItem).startsAt, locale, (first as AppointmentItem).timezone)}
                  </span>
                  <Tooltip>
                    <TooltipTrigger render={<Button variant="ghost" size="icon-xs" aria-label={t('inbox.seeMore')} onClick={() => setDetails(type)} />}>
                      <Maximize2 className="size-3.5" />
                    </TooltipTrigger>
                    <TooltipContent>{t('inbox.seeMore')}</TooltipContent>
                  </Tooltip>
                  {type === 'appointments' ? (
                    <AppointmentMenu onEdit={() => setEditing(first as AppointmentItem)} onDelete={() => setDeleting(first as AppointmentItem)} />
                  ) : null}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
      {run ? (
        <ActionDialog
          key={`${run.integration.id}:${run.action.key}`}
          {...run}
          contact={contact}
          conversationId={conversationId}
          onClose={() => {
            setRun(null);
            load(true);
          }}
        />
      ) : null}
      {details ? <RecordsDialog type={details} records={records} onClose={() => setDetails(null)} onEdit={setEditing} onDelete={setDeleting} /> : null}
      {editing ? (
        <EditAppointmentDialog
          a={editing}
          conversationId={conversationId}
          onClose={() => setEditing(null)}
          onDone={() => {
            setEditing(null);
            load(true);
          }}
        />
      ) : null}
      {deleting ? (
        <DeleteAppointmentDialog
          a={deleting}
          conversationId={conversationId}
          onClose={() => setDeleting(null)}
          onDone={() => {
            setDeleting(null);
            load(true);
            if (records.appointments.length <= 1) setDetails((d) => (d === 'appointments' ? null : d));
          }}
        />
      ) : null}
    </>
  );
}

function CopyBtn({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false);
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-xs"
      aria-label={label}
      onClick={() => {
        void navigator.clipboard.writeText(text).then(() => {
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        });
      }}
    >
      {done ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
    </Button>
  );
}

function Line({ label, value, link }: { label: string; value: string | null; link?: boolean }) {
  const t = useTranslations('Integrations');
  if (!value) return null;
  return (
    <div className="flex min-w-0 items-center gap-2 text-sm">
      <span className="text-muted-foreground w-24 shrink-0 text-xs">{label}</span>
      {link ? (
        <a href={value} target="_blank" rel="noreferrer" title={value} className="min-w-0 flex-1 truncate font-mono text-xs underline">
          {value}
        </a>
      ) : (
        <span className="min-w-0 flex-1 break-words">{value}</span>
      )}
      {link ? (
        <Button type="button" variant="ghost" size="icon-xs" aria-label={t('inbox.openLink')} render={<a href={value} target="_blank" rel="noreferrer" />}>
          <ExternalLink className="size-3.5" />
        </Button>
      ) : null}
      <CopyBtn text={value} label={t('inbox.copy')} />
    </div>
  );
}

function RecordsDialog({ type, records, onClose, onEdit, onDelete }: { type: 'appointments' | 'payments'; records: ContactRecords; onClose: () => void; onEdit: (a: AppointmentItem) => void; onDelete: (a: AppointmentItem) => void }) {
  const t = useTranslations('Integrations');
  const locale = useLocale();
  const items = type === 'payments' ? records.payments : records.appointments;
  // Appointments get Delete / Edit instead of Close: in the footer for one appointment, on each card when there are several.
  const single = type === 'appointments' && items.length === 1 ? (items[0] as AppointmentItem) : null;

  const textOf = (it: AppointmentItem | PaymentItem): string => {
    if (type === 'payments') {
      const p = it as PaymentItem;
      return [p.reference, formatMoney(p.amount, p.currency || 'NGN', locale), p.description, p.status, p.checkoutUrl].filter(Boolean).join('\n');
    }
    const a = it as AppointmentItem;
    return [a.title, fmtWhen(a.startsAt, locale, a.timezone), a.status, a.meetLink, a.eventLink].filter(Boolean).join('\n');
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex max-h-[85vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-lg">
        <DialogHeader className="px-4 pt-4 pr-12 pb-2">
          <DialogTitle>{t(`inbox.${type}`)}</DialogTitle>
        </DialogHeader>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-3">
          {items.map((it) => (
            <div key={it.id} className="bg-muted/50 min-w-0 space-y-1.5 rounded-lg p-3">
              {type === 'payments' ? <PaymentDetails p={it as PaymentItem} locale={locale} /> : <AppointmentDetails a={it as AppointmentItem} locale={locale} />}
              <div className="flex items-center justify-end gap-2 pt-1">
                <CopyAll text={textOf(it)} />
                {type === 'appointments' && !single ? (
                  <>
                    <Button variant="outline" size="xs" onClick={() => onEdit(it as AppointmentItem)}>
                        {t('inbox.edit')}
                      </Button>
                    <Button variant="destructive" size="xs" onClick={() => onDelete(it as AppointmentItem)}>
                      {t('inbox.delete')}
                    </Button>
                  </>
                ) : null}
              </div>
            </div>
          ))}
        </div>
        <DialogFooter className="m-0 rounded-none px-4 py-3">
          {single ? (
            <>
              <Button variant="destructive" onClick={() => onDelete(single)}>
                {t('inbox.delete')}
              </Button>
              <Button onClick={() => onEdit(single)}>{t('inbox.edit')}</Button>
            </>
          ) : (
            <Button onClick={onClose}>{t('inbox.close')}</Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CopyAll({ text }: { text: string }) {
  const t = useTranslations('Integrations');
  const [done, setDone] = useState(false);
  return (
    <Button
      type="button"
      variant="outline"
      size="xs"
      onClick={() => {
        void navigator.clipboard.writeText(text).then(() => {
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        });
      }}
    >
      {done ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
      {done ? t('inbox.copied') : t('inbox.copyAll')}
    </Button>
  );
}

function AppointmentDetails({ a, locale }: { a: AppointmentItem; locale: string }) {
  const t = useTranslations('Integrations');
  const mins = minutesBetween(a.startsAt, a.endsAt);
  return (
    <>
      <div className="flex items-center justify-between gap-2">
        <p className="min-w-0 truncate text-sm font-medium">{a.title}</p>
        <StatusBadge status={a.status} />
      </div>
      <Line label={t('inbox.when')} value={`${fmtWhen(a.startsAt, locale, a.timezone)}${mins ? ` · ${mins} min` : ''}`} />
      <Line label={t('inbox.meetingLink')} value={a.meetLink} link />
      <Line label={t('inbox.calendarLink')} value={a.eventLink} link />
      <Line label={t('inbox.invitee')} value={a.inviteeEmail} />
      <Line label={t('inbox.bookedBy')} value={a.bookedBy} />
      <Line label={t('inbox.lastUpdate')} value={a.lastUpdate} />
    </>
  );
}

function PaymentDetails({ p, locale }: { p: PaymentItem; locale: string }) {
  const t = useTranslations('Integrations');
  return (
    <>
      <div className="flex items-center justify-between gap-2">
        <p className="min-w-0 truncate text-sm font-medium">{formatMoney(p.amount, p.currency || 'NGN', locale)}</p>
        <StatusBadge status={p.status} />
      </div>
      <Line label={t('inbox.reference')} value={p.reference} />
      <Line label={t('inbox.for')} value={p.description} />
      <Line label={t('inbox.paidAt')} value={p.paidAt ? fmtWhen(p.paidAt, locale) : null} />
      <Line label={t('inbox.channel')} value={p.channel} />
      <Line label={t('inbox.paymentLink')} value={p.checkoutUrl} link />
    </>
  );
}
