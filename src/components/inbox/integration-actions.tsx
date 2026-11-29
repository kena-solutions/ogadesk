'use client';

// Contact-panel buttons from the workspace's connected integrations (Google Calendar "Book now", Paystack "Send
// payment link"). What each one asks for is described in src/lib/integrations/providers.ts; the run goes through
// POST /api/integrations/inbox-actions, which logs who did it.

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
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
import { Input } from '@/components/ui/input';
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
}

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
    case 'today':
      return today();
    default:
      return '';
  }
}

export function IntegrationActions({ contact }: { contact: ContactLike }) {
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
            onClose={() => setOpen(null)}
          />
        ) : null}
      </div>
    </>
  );
}

function ActionDialog({
  integration,
  action,
  contact,
  onClose,
}: {
  integration: Connected;
  action: InboxAction;
  contact: ContactLike;
  onClose: () => void;
}) {
  const t = useTranslations('Integrations');
  const helper = providerFor(integration.kind)?.inboxActions.find(
    (a) => !a.button
  );
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      action.fields.map((f) => [f.name, initial(f, contact, t)])
    )
  );
  const [helperDate, setHelperDate] = useState(today());
  const [helperText, setHelperText] = useState<string | null>(null);
  const [busy, setBusy] = useState<'run' | 'helper' | null>(null);
  const [done, setDone] = useState<{
    text: string;
    link: string | null;
  } | null>(null);
  const [copied, setCopied] = useState(false);

  const run = async () => {
    setBusy('run');
    try {
      const r = await post<{
        ok: boolean;
        result: string;
        link: string | null;
      }>({ integration_id: integration.id, action: action.key, values });
      if (!r.ok) throw new Error(r.result);
      setDone({ text: r.result, link: r.link });
      toast.success(t('inbox.done'));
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

  const missing = action.fields.some(
    (f) => f.required && !(values[f.name] ?? '').trim()
  );

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t(`inbox.actions.${action.key}`)}</DialogTitle>
          <DialogDescription>
            {t(`inbox.help.${action.key}`, { name: integration.name })}
          </DialogDescription>
        </DialogHeader>

        {done ? (
          <div className="space-y-3">
            {done.link ? (
              <div className="bg-muted flex items-center gap-2 rounded-lg p-3 text-sm">
                <span className="min-w-0 flex-1 truncate font-mono">
                  {done.link}
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    void navigator.clipboard
                      .writeText(done.link as string)
                      .then(() => {
                        setCopied(true);
                        setTimeout(() => setCopied(false), 1500);
                      });
                  }}
                >
                  {copied ? (
                    <Check className="size-4" />
                  ) : (
                    <Copy className="size-4" />
                  )}
                  {copied ? t('inbox.copied') : t('inbox.copyLink')}
                </Button>
              </div>
            ) : (
              <pre className="bg-muted max-h-48 overflow-auto rounded-lg p-3 text-xs whitespace-pre-wrap">
                {done.text}
              </pre>
            )}
            <DialogFooter>
              <Button onClick={onClose}>{t('inbox.close')}</Button>
            </DialogFooter>
          </div>
        ) : (
          <div className="space-y-3">
            {action.fields.map((f) => (
              <div key={f.name} className="space-y-1.5">
                <Label htmlFor={`ia-${f.name}`}>
                  {t(`inbox.fields.${f.name}`)}
                  {f.required ? null : (
                    <span className="text-muted-foreground ml-1 text-xs">
                      {t('inbox.optional')}
                    </span>
                  )}
                </Label>
                {f.type === 'textarea' ? (
                  <Textarea
                    id={`ia-${f.name}`}
                    rows={3}
                    value={values[f.name] ?? ''}
                    onChange={(e) =>
                      setValues((v) => ({ ...v, [f.name]: e.target.value }))
                    }
                  />
                ) : (
                  <Input
                    id={`ia-${f.name}`}
                    type={
                      f.type === 'datetime'
                        ? 'datetime-local'
                        : f.type === 'date'
                          ? 'date'
                          : f.type === 'number'
                            ? 'number'
                            : 'text'
                    }
                    value={values[f.name] ?? ''}
                    onChange={(e) =>
                      setValues((v) => ({ ...v, [f.name]: e.target.value }))
                    }
                  />
                )}
              </div>
            ))}

            {helper ? (
              <div className="space-y-2 rounded-lg border p-3">
                <div className="flex items-end gap-2">
                  <div className="flex-1 space-y-1.5">
                    <Label htmlFor="ia-helper-date">
                      {t('inbox.freeTimesOn')}
                    </Label>
                    <Input
                      id="ia-helper-date"
                      type="date"
                      value={helperDate}
                      onChange={(e) => setHelperDate(e.target.value)}
                    />
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={busy !== null || !helperDate}
                    onClick={() => void checkTimes()}
                  >
                    {busy === 'helper' ? (
                      <Loader2 className="size-4 animate-spin" />
                    ) : null}
                    {t('inbox.checkTimes')}
                  </Button>
                </div>
                {helperText ? (
                  <pre className="bg-muted max-h-32 overflow-auto rounded p-2 text-xs whitespace-pre-wrap">
                    {helperText}
                  </pre>
                ) : null}
              </div>
            ) : null}

            <DialogFooter>
              <Button variant="outline" onClick={onClose}>
                {t('inbox.cancel')}
              </Button>
              <Button
                disabled={busy !== null || missing}
                onClick={() => void run()}
              >
                {busy === 'run' ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : null}
                {t(`inbox.actions.${action.key}`)}
              </Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
