'use client';

// Edit / delete one appointment from the contact panel: the "⋮" menu, the edit form and the delete confirmation.

import { useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { MoreVertical, Pencil, Trash2 } from 'lucide-react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import type { AppointmentItem } from '@/lib/integrations/contact-records';

/** The appointment's start as wall-clock date/time in its own time zone (what the edit form shows). */
function localParts(iso: string | null, timeZone: string | null): { date: string; time: string } {
  const d = iso ? new Date(iso) : null;
  if (!d || Number.isNaN(d.getTime())) return { date: '', time: '' };
  const fmt = (tz?: string) =>
    Object.fromEntries(
      new Intl.DateTimeFormat('en-CA', { ...(tz ? { timeZone: tz } : {}), hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
        .formatToParts(d)
        .map((p) => [p.type, p.value]),
    );
  let p: Record<string, string>;
  try {
    p = fmt(timeZone ?? undefined);
  } catch {
    p = fmt();
  }
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}

interface Sent {
  ok: boolean;
  error?: string;
}

async function call(id: string, init: RequestInit): Promise<Sent | null> {
  const res = await fetch(`/api/integrations/contact-records/${id}`, { ...init, headers: { 'content-type': 'application/json' } });
  const j = (await res.json().catch(() => ({}))) as { error?: string; ok?: boolean; sent?: Sent | null };
  if (!res.ok || j.ok === false) throw new Error(j.error || `HTTP ${res.status}`);
  return j.sent ?? null;
}

/** "Tell the customer in this chat", shown only when the panel is open on a conversation. */
function TellCustomer({ checked, onChange }: { checked: boolean; onChange: (on: boolean) => void }) {
  const t = useTranslations('Integrations');
  return (
    <label className="flex cursor-pointer items-center gap-2 text-sm">
      <Checkbox checked={checked} onCheckedChange={(on) => onChange(Boolean(on))} />
      {t('inbox.tellCustomerInChat')}
    </label>
  );
}

function useReport() {
  const t = useTranslations('Integrations');
  return (done: string, sent: Sent | null) => {
    if (sent && !sent.ok) toast.warning(t('inbox.sentFailedWhy', { reason: sent.error ?? '' }));
    else toast.success(sent ? `${done} ${t('inbox.sentOk')}` : done);
  };
}

/** The vertical-ellipsis menu beside the expand icon. */
export function AppointmentMenu({ onEdit, onDelete }: { onEdit: () => void; onDelete: () => void }) {
  const t = useTranslations('Integrations');
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="ghost" size="icon-xs" aria-label={t('inbox.more')} />}>
        <MoreVertical className="size-3.5" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="border-border bg-popover w-36">
        <DropdownMenuItem onClick={onEdit}>
          <Pencil className="size-3.5" />
          {t('inbox.edit')}
        </DropdownMenuItem>
        <DropdownMenuItem variant="destructive" onClick={onDelete}>
          <Trash2 className="size-3.5" />
          {t('inbox.delete')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function EditAppointmentDialog({ a, conversationId, onClose, onDone }: { a: AppointmentItem; conversationId: string | null; onClose: () => void; onDone: () => void }) {
  const t = useTranslations('Integrations');
  const locale = useLocale();
  const report = useReport();
  const [tell, setTell] = useState(true);
  const start = localParts(a.startsAt, a.timezone);
  const mins = a.startsAt && a.endsAt ? Math.max(5, Math.round((Date.parse(a.endsAt) - Date.parse(a.startsAt)) / 60000)) : 30;
  const [title, setTitle] = useState(a.title);
  const [date, setDate] = useState(start.date);
  const [time, setTime] = useState(start.time);
  const [duration, setDuration] = useState(String(mins));
  const [busy, setBusy] = useState(false);
  const valid = !!date && !!time && Number(duration) >= 5 && title.trim().length > 0;

  const save = async () => {
    setBusy(true);
    try {
      const sent = await call(a.id, { method: 'PATCH', body: JSON.stringify({ title: title.trim(), date, time, duration_minutes: Number(duration), conversation_id: conversationId, send_to_chat: tell && !!conversationId, locale }) });
      report(t('inbox.apptSaved'), sent);
      onDone();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('inbox.failed'));
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('inbox.editAppointment')}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="appt-title">{t('inbox.apptTitle')}</Label>
            <Input id="appt-title" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="appt-date">{t('inbox.apptDate')}</Label>
              <Input id="appt-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="appt-time">{t('inbox.apptTime')}</Label>
              <Input id="appt-time" type="time" value={time} onChange={(e) => setTime(e.target.value)} />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="appt-duration">{t('inbox.apptDuration')}</Label>
            <Input id="appt-duration" type="number" min={5} max={480} step={5} value={duration} onChange={(e) => setDuration(e.target.value)} />
          </div>
          {conversationId ? <TellCustomer checked={tell} onChange={setTell} /> : null}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            {t('inbox.cancel')}
          </Button>
          <Button onClick={() => void save()} disabled={busy || !valid}>
            {t('inbox.apptSave')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function DeleteAppointmentDialog({ a, conversationId, onClose, onDone }: { a: AppointmentItem; conversationId: string | null; onClose: () => void; onDone: () => void }) {
  const t = useTranslations('Integrations');
  const locale = useLocale();
  const report = useReport();
  const [tell, setTell] = useState(true);
  const askToTell = !!conversationId && a.status !== 'Completed';
  const [busy, setBusy] = useState(false);

  const remove = async () => {
    setBusy(true);
    try {
      const sent = await call(a.id, { method: 'DELETE', body: JSON.stringify({ conversation_id: conversationId, send_to_chat: tell && askToTell, locale }) });
      report(t('inbox.apptDeleted'), sent);
      onDone();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('inbox.failed'));
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{t('inbox.deleteAppointmentTitle')}</DialogTitle>
          <DialogDescription>{t('inbox.deleteAppointmentBody')}</DialogDescription>
        </DialogHeader>
        <p className="truncate text-sm font-medium">{a.title}</p>
        {askToTell ? <TellCustomer checked={tell} onChange={setTell} /> : null}
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            {t('inbox.cancel')}
          </Button>
          <Button variant="destructive" onClick={() => void remove()} disabled={busy}>
            {t('inbox.delete')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
