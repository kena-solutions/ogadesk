'use client';

// Contact-panel buttons from the workspace's connected integrations (Google Calendar "Book now", Paystack "Send
// payment link"). What each one asks for, and how its form is laid out, is described in src/lib/integrations/providers.ts;
// the run goes through POST /api/integrations/inbox-actions, which logs who did it and can post the result in the chat.

import { useEffect, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { toast } from 'sonner';
import {
  CalendarClock,
  CalendarPlus,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  CreditCard,
  ExternalLink,
  Loader2,
  Plug,
  Plus,
} from 'lucide-react';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Checkbox } from '@/components/ui/checkbox';
import { DateTimePicker } from '@/components/ui/date-time-picker';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  providerFor,
  type InboxAction,
  type InboxField,
} from '@/lib/integrations/providers';
import { formatMoney } from '@/lib/integrations/send-details';

interface Connected {
  id: string;
  kind: string;
  name: string;
}
interface ContactLike {
  name?: string | null;
  email?: string | null;
  phone?: string | null;
}
interface SendResult {
  ok: boolean;
  error?: string;
  text: string;
}
interface BookingResult {
  kind: 'booking';
  title: string;
  localDate: string;
  localTime: string;
  minutes: number;
  timezone: string;
  meetLink: string | null;
  htmlLink: string | null;
}
interface PaymentResult {
  kind: 'payment';
  link: string;
  amount: number;
  currency: string;
  description: string;
}
interface RunResult {
  ok: boolean;
  result: string;
  link: string | null;
  data: BookingResult | PaymentResult | null;
  sent: SendResult | null;
}
const DURATIONS = ['10', '30', '60'] as const;
const nowLocal = () => {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};

const ICONS: Record<string, typeof Plug> = {
  google_calendar: CalendarPlus,
  paystack: CreditCard,
};

async function post<T>(body: unknown): Promise<T> {
  const res = await fetch('/api/integrations/inbox-actions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const j = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(j.error || `HTTP ${res.status}`);
  return j;
}

function today() {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** The day before / after a YYYY-MM-DD (pure calendar arithmetic, no time zone). */
export function shiftDay(day: string, delta: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

function initial(
  f: InboxField,
  contact: ContactLike,
  t: (k: string, v?: Record<string, string>) => string
): string {
  switch (f.prefill) {
    case 'contact_name':
      return contact.name ?? '';
    case 'contact_email':
      return contact.email ?? '';
    case 'contact_phone':
      return contact.phone ?? '';
    case 'default_duration':
      return '30';
    case 'default_true':
      return 'true';
    case 'appointment_title':
      return contact.name
        ? t('inbox.appointmentWith', { name: contact.name })
        : '';
    case 'today':
      return today();
    default:
      return '';
  }
}

export function IntegrationActions({ contact, conversationId = null }: { contact: ContactLike; conversationId?: string | null }) {
  const t = useTranslations('Integrations');
  const [connected, setConnected] = useState<Connected[]>([]);
  const [open, setOpen] = useState<{
    integration: Connected;
    action: InboxAction;
  } | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/integrations/inbox-actions')
      .then((r) => (r.ok ? r.json() : { integrations: [] }))
      .then((j: { integrations?: Connected[] }) => {
        if (!cancelled) setConnected(j.integrations ?? []);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const buttons = connected.flatMap((integration) =>
    (providerFor(integration.kind)?.inboxActions ?? [])
      .filter((a) => a.button)
      .map((action) => ({ integration, action }))
  );
  if (buttons.length === 0) return null;

  return (
    <>
      <div className="border-border my-4 border-t" />
      <div>
        <div className="text-muted-foreground flex items-center gap-2 px-1 text-xs font-medium tracking-wider uppercase">
          <Plug className="h-3 w-3" />
          {t('inbox.title')}
        </div>
        {/* Two per row; more wrap onto the next row. */}
        <div className="mt-2 grid grid-cols-2 gap-2">
          {buttons.map(({ integration, action }) => {
            const Icon = ICONS[integration.kind] ?? Plug;
            return (
              <Button
                key={`${integration.id}:${action.key}`}
                variant="outline"
                size="sm"
                className="h-8 min-w-0 justify-start gap-1.5 px-2"
                onClick={() => setOpen({ integration, action })}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{t(`inbox.actions.${action.key}`)}</span>
              </Button>
            );
          })}
        </div>
        {open ? (
          <ActionDialog
            key={`${open.integration.id}:${open.action.key}`}
            {...open}
            contact={contact}
            conversationId={conversationId}
            onClose={() => setOpen(null)}
          />
        ) : null}
      </div>
    </>
  );
}

/** "2026-11-30 (Mon): 09:00, 09:30" lines from the availability tool -> [{ date, times }]. Null when the text is not that shape. */
export function parseFreeTimes(text: string): { date: string; times: string[] }[] | null {
  const rows: { date: string; times: string[] }[] = [];
  for (const line of text.split('\n')) {
    const m = /^(\d{4}-\d{2}-\d{2}) \([^)]*\): (.+)$/.exec(line.trim());
    if (!m) continue;
    const times = m[2]!.split(',').map((x) => x.trim()).filter((x) => /^\d{2}:\d{2}$/.test(x));
    if (times.length) rows.push({ date: m[1]!, times });
  }
  return rows.length ? rows : null;
}

/** "Free times" next to Duration: a small popover with a day stepper; the free times of that day load by themselves. */
function FreeTimesButton({
  integrationId,
  helperKey,
  startDay,
  onPick,
}: {
  integrationId: string;
  helperKey: string;
  startDay: string | null;
  onPick: (value: string) => void;
}) {
  const t = useTranslations('Integrations');
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const [day, setDay] = useState(startDay ?? today());
  const [state, setState] = useState<{ loading: boolean; times: string[]; error: string | null }>({ loading: false, times: [], error: null });

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setState({ loading: true, times: [], error: null });
    post<{ ok: boolean; result: string }>({ integration_id: integrationId, action: helperKey, values: { date: day } })
      .then((r) => {
        if (cancelled) return;
        const rows = parseFreeTimes(r.result);
        setState({ loading: false, times: rows?.find((x) => x.date === day)?.times ?? [], error: null });
      })
      .catch((e) => {
        if (!cancelled) setState({ loading: false, times: [], error: e instanceof Error ? e.message : t('inbox.failed') });
      });
    return () => {
      cancelled = true;
    };
  }, [open, day, integrationId, helperKey, t]);

  const label = new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`));

  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        if (o) setDay(startDay ?? today());
        setOpen(o);
      }}
    >
      <PopoverTrigger render={<Button type="button" variant="outline" className="h-9 gap-1.5 px-3" />}>
        <CalendarClock className="size-4" />
        {t('inbox.freeTimes')}
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72">
        <div className="flex items-center justify-between">
          <Button type="button" variant="ghost" size="icon-sm" disabled={day <= today()} aria-label={t('inbox.previousDay')} onClick={() => setDay((d) => shiftDay(d, -1))}>
            <ChevronLeft className="size-4" />
          </Button>
          <span className="text-sm font-medium">{label}</span>
          <Button type="button" variant="ghost" size="icon-sm" aria-label={t('inbox.nextDay')} onClick={() => setDay((d) => shiftDay(d, 1))}>
            <ChevronRight className="size-4" />
          </Button>
        </div>
        <div className="max-h-52 overflow-y-auto">
          {state.loading ? (
            <p className="text-muted-foreground flex items-center gap-2 py-4 text-sm"><Loader2 className="size-4 animate-spin" />{t('inbox.loadingTimes')}</p>
          ) : state.error ? (
            <p className="py-3 text-sm text-red-600 dark:text-red-400">{state.error}</p>
          ) : state.times.length === 0 ? (
            <p className="text-muted-foreground py-4 text-sm">{t('inbox.noFreeTimes')}</p>
          ) : (
            <div className="grid grid-cols-4 gap-1.5">
              {state.times.map((time) => (
                <button
                  key={time}
                  type="button"
                  onClick={() => {
                    onPick(`${day}T${time}`);
                    setOpen(false);
                  }}
                  className="hover:bg-primary/10 hover:border-primary rounded-md border px-1 py-1 text-xs tabular-nums"
                >
                  {time}
                </button>
              ))}
            </div>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function ActionDialog({
  integration,
  action,
  contact,
  conversationId,
  onClose,
}: {
  integration: Connected;
  action: InboxAction;
  contact: ContactLike;
  conversationId: string | null;
  onClose: () => void;
}) {
  const t = useTranslations('Integrations');
  const locale = useLocale();
  const helper = providerFor(integration.kind)?.inboxActions.find(
    (a) => !a.button
  );
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      action.fields.map((f) => [f.name, initial(f, contact, t)])
    )
  );
  const [durationChoice, setDurationChoice] = useState<string>('30');
  const [shownCollapsed, setShownCollapsed] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [sendToChat, setSendToChat] = useState(true);
  const [done, setDone] = useState<RunResult | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const set = (name: string, v: string) => setValues((cur) => ({ ...cur, [name]: v }));

  const run = async () => {
    setBusy(true);
    try {
      const r = await post<RunResult>({
        integration_id: integration.id,
        action: action.key,
        values,
        conversation_id: conversationId,
        send_to_chat: sendToChat && !!conversationId,
        locale,
      });
      if (!r.ok) throw new Error(r.result);
      setDone(r);
      toast.success(t('inbox.done'));
      if (r.sent && !r.sent.ok) toast.warning(t('inbox.sentFailed'));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('inbox.failed'));
    } finally {
      setBusy(false);
    }
  };

  const copy = (key: string, text: string) => {
    void navigator.clipboard.writeText(text).then(() => {
      setCopied(key);
      setTimeout(() => setCopied(null), 1500);
    });
  };

  const missing = action.fields.some(
    (f) => f.required && !(values[f.name] ?? '').trim()
  );
  const canSend = !!conversationId && !!action.postsToChat;
  const startDay = /^\d{4}-\d{2}-\d{2}/.test(values.start ?? '') ? values.start!.slice(0, 10) : null;

  // Some fields read differently per action (the customer email on Book now sends an invitation; on a payment link it fills checkout).
  const fieldLabel = (f: InboxField) => (t.has(`inbox.fields.${action.key}_${f.name}`) ? t(`inbox.fields.${action.key}_${f.name}`) : t(`inbox.fields.${f.name}`));

  const renderField = (f: InboxField) => {
    if (f.collapsed && !shownCollapsed[f.name] && !(values[f.name] ?? '').trim()) {
      return (
        <Button key={f.name} type="button" variant="ghost" size="sm" className="text-muted-foreground -ml-2 h-7 gap-1 px-2" onClick={() => setShownCollapsed((s) => ({ ...s, [f.name]: true }))}>
          <Plus className="size-3.5" />
          {t(`inbox.add_${f.name}`)}
        </Button>
      );
    }
    const label = (
      <Label htmlFor={`ia-${f.name}`}>
        {fieldLabel(f)}
        {f.required || f.type === 'boolean' ? null : (
          <span className="text-muted-foreground ml-1 text-xs">{t('inbox.optional')}</span>
        )}
      </Label>
    );
    if (f.type === 'boolean') {
      return (
        <label key={f.name} className="flex cursor-pointer items-start gap-2 text-sm">
          <Checkbox
            id={`ia-${f.name}`}
            checked={values[f.name] === 'true'}
            onCheckedChange={(on) => set(f.name, on ? 'true' : 'false')}
            className="mt-0.5"
          />
          <span className="min-w-0">
            {fieldLabel(f)}
            <span className="text-muted-foreground block text-xs">{t(`inbox.hints.${f.name}`)}</span>
          </span>
        </label>
      );
    }
    if (f.type === 'datetime' || f.type === 'date') {
      return (
        <div key={f.name} className="min-w-0 space-y-1.5">
          {label}
          <DateTimePicker
            id={`ia-${f.name}`}
            mode={f.type}
            min={f.type === 'datetime' ? nowLocal() : undefined}
            value={values[f.name] ?? ''}
            onChange={(v) => set(f.name, v)}
          />
        </div>
      );
    }
    if (f.type === 'duration') {
      return (
        <div key={f.name} className="min-w-0 space-y-1.5">
          {label}
          <Select
            value={durationChoice}
            onValueChange={(v) => {
              if (!v) return;
              setDurationChoice(v);
              if (v !== 'custom') set(f.name, v);
              else if (DURATIONS.includes(values[f.name] as (typeof DURATIONS)[number])) set(f.name, '45');
            }}
          >
            <SelectTrigger id={`ia-${f.name}`} className="w-full">
              <SelectValue>{(v: string | null) => (v ? t(`inbox.durations.${v}`) : '')}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {[...DURATIONS, 'custom'].map((d) => (
                <SelectItem key={d} value={d}>
                  {t(`inbox.durations.${d}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {durationChoice === 'custom' ? (
            <Input
              type="number"
              min={5}
              max={480}
              aria-label={t('inbox.customMinutes')}
              placeholder={t('inbox.customMinutes')}
              value={values[f.name] ?? ''}
              onChange={(e) => set(f.name, e.target.value)}
            />
          ) : null}
        </div>
      );
    }
    return (
      <div key={f.name} className="min-w-0 space-y-1.5">
        {label}
        {f.type === 'textarea' ? (
          <Textarea id={`ia-${f.name}`} rows={3} value={values[f.name] ?? ''} onChange={(e) => set(f.name, e.target.value)} />
        ) : (
          <Input
            id={`ia-${f.name}`}
            type={f.type === 'number' ? 'number' : 'text'}
            value={values[f.name] ?? ''}
            onChange={(e) => set(f.name, e.target.value)}
          />
        )}
      </div>
    );
  };

  const fieldByName = new Map(action.fields.map((f) => [f.name, f]));
  const rows: string[][] = action.layout ?? action.fields.map((f) => [f.name]);
  const renderRow = (row: string[], i: number) => {
    const hasButton = row.includes('@freeTimes');
    const cells = row.map((name) =>
      name === '@freeTimes' ? (
        helper ? (
          <div key={name} className="self-end">
            <FreeTimesButton integrationId={integration.id} helperKey={helper.key} startDay={startDay} onPick={(v) => set('start', v)} />
          </div>
        ) : null
      ) : fieldByName.get(name) ? (
        renderField(fieldByName.get(name)!)
      ) : null
    );
    if (row.length === 1) return <div key={i}>{cells[0]}</div>;
    const cols = hasButton ? 'sm:grid-cols-[minmax(0,1fr)_9.5rem_auto]' : row.length === 2 ? 'sm:grid-cols-2' : 'sm:grid-cols-3';
    return (
      <div key={i} className={`grid items-start gap-3 ${cols}`}>
        {cells}
      </div>
    );
  };

  const booking = done?.data?.kind === 'booking' ? done.data : null;
  const payment = done?.data?.kind === 'payment' ? done.data : null;
  const summary = booking
    ? t('inbox.bookedSummary', {
        title: booking.title,
        when: `${new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${booking.localDate}T00:00:00Z`))} · ${booking.localTime}`,
        minutes: booking.minutes,
      })
    : payment
      ? t('inbox.paymentSummary', { amount: formatMoney(payment.amount, payment.currency, locale), description: payment.description })
      : null;

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex max-h-[90vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-xl">
        <DialogHeader className="px-4 pt-4 pr-12 pb-2">
          <DialogTitle>{t(`inbox.actions.${action.key}`)}</DialogTitle>
          <DialogDescription className="break-words">
            {t(`inbox.help.${action.key}`, { name: integration.name })}
          </DialogDescription>
        </DialogHeader>

        {/* The body scrolls; the buttons below it never leave the screen. */}
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-3">
          {done ? (
            <>
              <div className="bg-muted min-w-0 space-y-3 rounded-lg p-3 text-sm">
                {summary ? <p className="font-medium break-words">{summary}</p> : <pre className="max-h-48 overflow-auto text-xs break-words whitespace-pre-wrap">{done.result}</pre>}
                {booking?.meetLink ? <LinkRow label={t('inbox.meetingLink')} url={booking.meetLink} copied={copied === 'meet'} onCopy={() => copy('meet', booking.meetLink!)} /> : null}
                {booking?.htmlLink ? <LinkRow label={t('inbox.calendarLink')} url={booking.htmlLink} copied={copied === 'cal'} onCopy={() => copy('cal', booking.htmlLink!)} /> : null}
                {payment ? <LinkRow label={t('inbox.paymentLink')} url={payment.link} copied={copied === 'pay'} onCopy={() => copy('pay', payment.link)} /> : null}
              </div>
              {done.sent ? (
                done.sent.ok ? (
                  <p className="text-sm text-emerald-600 dark:text-emerald-400">{t('inbox.sentOk')}</p>
                ) : (
                  <div className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm dark:border-amber-900 dark:bg-amber-950/30">
                    <p className="break-words">{t('inbox.sentFailedWhy', { reason: done.sent.error ?? '' })}</p>
                    <Button size="sm" variant="outline" onClick={() => copy('msg', done.sent!.text)}>
                      {copied === 'msg' ? <Check className="size-4" /> : <Copy className="size-4" />}
                      {t('inbox.copyMessage')}
                    </Button>
                  </div>
                )
              ) : null}
            </>
          ) : (
            <>
              {rows.map(renderRow)}
              {canSend ? (
                <label className="flex cursor-pointer items-center gap-2 text-sm">
                  <Checkbox checked={sendToChat} onCheckedChange={(on) => setSendToChat(Boolean(on))} />
                  {t(action.postsToChat === 'payment' ? 'inbox.sendLinkToChat' : 'inbox.sendDetailsToChat')}
                </label>
              ) : null}
            </>
          )}
        </div>

        <DialogFooter className="m-0 rounded-none px-4 py-3">
          {done ? (
            <Button onClick={onClose}>{t('inbox.close')}</Button>
          ) : (
            <>
              <Button variant="outline" onClick={onClose}>
                {t('inbox.cancel')}
              </Button>
              <Button disabled={busy || missing} onClick={() => void run()}>
                {busy ? <Loader2 className="size-4 animate-spin" /> : null}
                {t(`inbox.actions.${action.key}`)}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** A link on its own line: small label, the address cut short, and Open / Copy icon buttons. Never wider than the dialog. */
function LinkRow({ label, url, copied, onCopy }: { label: string; url: string; copied: boolean; onCopy: () => void }) {
  const t = useTranslations('Integrations');
  return (
    <div className="min-w-0 space-y-1">
      <span className="text-muted-foreground block text-xs">{label}</span>
      <div className="flex min-w-0 items-center gap-1.5">
        <a href={url} target="_blank" rel="noreferrer" title={url} className="min-w-0 flex-1 truncate font-mono text-xs underline">
          {url}
        </a>
        <Button size="icon-sm" variant="outline" aria-label={t('inbox.openLink')} render={<a href={url} target="_blank" rel="noreferrer" />}>
          <ExternalLink className="size-4" />
        </Button>
        <Button size="icon-sm" variant="outline" aria-label={copied ? t('inbox.copied') : t('inbox.copyLink')} onClick={onCopy}>
          {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
        </Button>
      </div>
    </div>
  );
}
