'use client';

// Contact-panel buttons from the workspace's connected integrations (Google Calendar "Book now", Paystack "Send
// payment link"). What each one asks for is described in src/lib/integrations/providers.ts; the run goes through
// POST /api/integrations/inbox-actions, which logs who did it.

import { useEffect, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { toast } from 'sonner';
import {
  CalendarPlus,
  Check,
  Copy,
  CreditCard,
  Loader2,
  Plug,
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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  providerFor,
  type InboxAction,
  type InboxField,
} from '@/lib/integrations/providers';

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
interface RunResult {
  ok: boolean;
  result: string;
  link: string | null;
  data: { kind: 'booking'; meetLink: string | null; htmlLink: string | null } | { kind: 'payment'; link: string } | null;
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
    case 'appointment_title':
      return contact.name
        ? t('inbox.appointmentWith', { name: contact.name })
        : '';
    case 'contact_phone':
      return contact.phone ?? '';
    case 'default_duration':
      return '30';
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
        <div className="mt-2 flex flex-wrap gap-2">
          {buttons.map(({ integration, action }) => {
            const Icon = ICONS[integration.kind] ?? Plug;
            return (
              <Button
                key={`${integration.id}:${action.key}`}
                variant="outline"
                size="sm"
                className="h-8 gap-1.5"
                onClick={() => setOpen({ integration, action })}
              >
                <Icon className="h-3.5 w-3.5" />
                {t(`inbox.actions.${action.key}`)}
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
function parseFreeTimes(text: string): { date: string; times: string[] }[] | null {
  const rows: { date: string; times: string[] }[] = [];
  for (const line of text.split('\n')) {
    const m = /^(\d{4}-\d{2}-\d{2}) \([^)]*\): (.+)$/.exec(line.trim());
    if (!m) continue;
    const times = m[2]!.split(',').map((x) => x.trim()).filter((x) => /^\d{2}:\d{2}$/.test(x));
    if (times.length) rows.push({ date: m[1]!, times });
  }
  return rows.length ? rows : null;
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
  const [helperDate, setHelperDate] = useState(today());
  const [helperText, setHelperText] = useState<string | null>(null);
  const [busy, setBusy] = useState<'run' | 'helper' | null>(null);
  const [sendToChat, setSendToChat] = useState(true);
  const [done, setDone] = useState<RunResult | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const set = (name: string, v: string) => setValues((cur) => ({ ...cur, [name]: v }));

  const run = async () => {
    setBusy('run');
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
      setBusy(null);
    }
  };

  const checkTimes = async () => {
    if (!helper) return;
    setBusy('helper');
    try {
      const r = await post<{ ok: boolean; result: string }>({
        integration_id: integration.id,
        action: helper.key,
        values: { date: helperDate },
      });
      setHelperText(r.result);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('inbox.failed'));
    } finally {
      setBusy(null);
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
  const free = helperText ? parseFreeTimes(helperText) : null;
  const canSend = !!conversationId && !!action.postsToChat;

  // Some fields read differently per action (the customer email on Book now sends an invitation; on a payment link it fills checkout).
  const fieldLabel = (f: InboxField) => (t.has(`inbox.fields.${action.key}_${f.name}`) ? t(`inbox.fields.${action.key}_${f.name}`) : t(`inbox.fields.${f.name}`));
  const renderField = (f: InboxField) => {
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
          <span>
            {fieldLabel(f)}
            <span className="text-muted-foreground block text-xs">{t(`inbox.hints.${f.name}`)}</span>
          </span>
        </label>
      );
    }
    if (f.type === 'datetime' || f.type === 'date') {
      return (
        <div key={f.name} className="space-y-1.5">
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
        <div key={f.name} className="space-y-1.5">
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
      <div key={f.name} className="space-y-1.5">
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

  // Consecutive `half` fields share a row (Start + Duration).
  const rows: InboxField[][] = [];
  for (const f of action.fields) {
    const last = rows[rows.length - 1];
    if (f.half && last && last.length === 1 && last[0]!.half) last.push(f);
    else rows.push([f]);
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t(`inbox.actions.${action.key}`)}</DialogTitle>
          <DialogDescription>
            {t(`inbox.help.${action.key}`, { name: integration.name })}
          </DialogDescription>
        </DialogHeader>

        {done ? (
          <div className="space-y-3">
            <div className="bg-muted space-y-2 rounded-lg p-3 text-sm">
              {done.data?.kind === 'payment' ? (
                <LinkRow label={t('inbox.paymentLink')} url={done.data.link} copied={copied === 'pay'} onCopy={() => copy('pay', (done.data as { link: string }).link)} />
              ) : done.data?.kind === 'booking' ? (
                <>
                  <p>{done.result.split('\n')[0]}</p>
                  {done.data.meetLink ? (
                    <LinkRow label={t('inbox.meetingLink')} url={done.data.meetLink} copied={copied === 'meet'} onCopy={() => copy('meet', (done.data as { meetLink: string }).meetLink)} />
                  ) : null}
                  {done.data.htmlLink ? <LinkRow label={t('inbox.calendarLink')} url={done.data.htmlLink} copied={copied === 'cal'} onCopy={() => copy('cal', (done.data as { htmlLink: string }).htmlLink)} /> : null}
                </>
              ) : (
                <pre className="max-h-48 overflow-auto text-xs whitespace-pre-wrap">{done.result}</pre>
              )}
            </div>
            {done.sent ? (
              done.sent.ok ? (
                <p className="text-sm text-emerald-600 dark:text-emerald-400">{t('inbox.sentOk')}</p>
              ) : (
                <div className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm dark:border-amber-900 dark:bg-amber-950/30">
                  <p>{t('inbox.sentFailedWhy', { reason: done.sent.error ?? '' })}</p>
                  <Button size="sm" variant="outline" onClick={() => copy('msg', done.sent!.text)}>
                    {copied === 'msg' ? <Check className="size-4" /> : <Copy className="size-4" />}
                    {t('inbox.copyMessage')}
                  </Button>
                </div>
              )
            ) : null}
            <DialogFooter>
              <Button onClick={onClose}>{t('inbox.close')}</Button>
            </DialogFooter>
          </div>
        ) : (
          <div className="space-y-3">
            {rows.map((row, i) =>
              row.length === 2 ? (
                <div key={i} className="grid gap-3 sm:grid-cols-2">
                  {row.map(renderField)}
                </div>
              ) : (
                renderField(row[0]!)
              )
            )}

            {helper ? (
              <div className="space-y-2 rounded-lg border p-3">
                <div className="flex items-end gap-2">
                  <div className="flex-1 space-y-1.5">
                    <Label htmlFor="ia-helper-date">{t('inbox.freeTimesOn')}</Label>
                    <DateTimePicker id="ia-helper-date" mode="date" value={helperDate} onChange={setHelperDate} />
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={busy !== null || !helperDate}
                    onClick={() => void checkTimes()}
                  >
                    {busy === 'helper' ? <Loader2 className="size-4 animate-spin" /> : null}
                    {t('inbox.checkTimes')}
                  </Button>
                </div>
                {free ? (
                  <div className="max-h-40 space-y-2 overflow-y-auto">
                    <p className="text-muted-foreground text-xs">{t('inbox.pickFreeTime')}</p>
                    {free.map((day) => (
                      <div key={day.date} className="flex flex-wrap items-center gap-1.5">
                        <span className="text-muted-foreground w-24 text-xs">{day.date}</span>
                        {day.times.map((time) => (
                          <button
                            key={time}
                            type="button"
                            onClick={() => set('start', `${day.date}T${time}`)}
                            className="hover:bg-primary/10 hover:border-primary rounded-md border px-2 py-0.5 text-xs tabular-nums"
                          >
                            {time}
                          </button>
                        ))}
                      </div>
                    ))}
                  </div>
                ) : helperText ? (
                  <pre className="bg-muted max-h-32 overflow-auto rounded p-2 text-xs whitespace-pre-wrap">{helperText}</pre>
                ) : null}
              </div>
            ) : null}

            {canSend ? (
              <label className="flex cursor-pointer items-center gap-2 text-sm">
                <Checkbox checked={sendToChat} onCheckedChange={(on) => setSendToChat(Boolean(on))} />
                {t(action.postsToChat === 'payment' ? 'inbox.sendLinkToChat' : 'inbox.sendDetailsToChat')}
              </label>
            ) : null}

            <DialogFooter>
              <Button variant="outline" onClick={onClose}>
                {t('inbox.cancel')}
              </Button>
              <Button disabled={busy !== null || missing} onClick={() => void run()}>
                {busy === 'run' ? <Loader2 className="size-4 animate-spin" /> : null}
                {t(`inbox.actions.${action.key}`)}
              </Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function LinkRow({ label, url, copied, onCopy }: { label: string; url: string; copied: boolean; onCopy: () => void }) {
  const t = useTranslations('Integrations');
  return (
    <div className="flex items-center gap-2">
      <span className="text-muted-foreground w-28 shrink-0 text-xs">{label}</span>
      <a href={url} target="_blank" rel="noreferrer" className="min-w-0 flex-1 truncate font-mono text-xs underline">
        {url}
      </a>
      <Button size="sm" variant="outline" onClick={onCopy}>
        {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
        {copied ? t('inbox.copied') : t('inbox.copyLink')}
      </Button>
    </div>
  );
}
