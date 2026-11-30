'use client';

// One entry of an integration's delivery log: who ran it, when, the inputs (already redacted by the server), and the
// result or error, each with a copy button.

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Check, Copy } from 'lucide-react';

import type { Call } from '@/components/settings/integrations-panel';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';

const fmt = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'medium' });

const tone = (status: string) =>
  status === 'ok' || status === 'approved' ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400' : status === 'error' || status === 'rejected' || status === 'expired' ? 'bg-red-500/15 text-red-700 dark:text-red-400' : 'bg-amber-500/15 text-amber-700 dark:text-amber-400';

/** Arguments as readable lines: `key: value` for a flat object, pretty JSON otherwise. */
export function argumentLines(args: unknown): { key: string; value: string }[] {
  if (!args || typeof args !== 'object' || Array.isArray(args)) return args == null ? [] : [{ key: '', value: JSON.stringify(args) }];
  return Object.entries(args as Record<string, unknown>).map(([key, v]) => ({ key, value: typeof v === 'string' ? v : JSON.stringify(v) }));
}

function CopyIcon({ text, label }: { text: string; label: string }) {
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

export function DeliveryDetailDialog({ call, onClose }: { call: Call; onClose: () => void }) {
  const t = useTranslations('Integrations.delivery');
  const args = argumentLines(call.arguments);
  const body = call.error ?? call.result;
  const who = call.by ?? (call.mode === 'manual' ? t('teammate') : t('ai'));
  const all = [
    call.tool_name,
    `${t('status')}: ${call.status}`,
    `${t('ranBy')}: ${who}`,
    `${t('when')}: ${fmt(call.created_at)}`,
    call.duration_ms != null ? `${t('duration')}: ${call.duration_ms} ms` : null,
    ...args.map((a) => (a.key ? `${a.key}: ${a.value}` : a.value)),
    body,
  ]
    .filter(Boolean)
    .join('\n');

  const row = (key: string, label: string, value: string) => (
    <div key={key} className="flex min-w-0 items-start gap-2 text-sm">
      <span className="text-muted-foreground w-24 shrink-0 pt-0.5 text-xs">{label}</span>
      <span className="min-w-0 flex-1 break-words">{value}</span>
      <CopyIcon text={value} label={t('copy')} />
    </div>
  );

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex max-h-[85vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-lg">
        <DialogHeader className="px-4 pt-4 pr-12 pb-2">
          <DialogTitle className="flex items-center gap-2 break-words">
            <span className="min-w-0 truncate">{call.tool_name}</span>
            <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ${tone(call.status)}`}>{call.status}</span>
          </DialogTitle>
        </DialogHeader>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-3">
          <div className="bg-muted/50 space-y-1.5 rounded-lg p-3">
            {row('by', t('ranBy'), who)}
            {row('when', t('when'), fmt(call.created_at))}
            {call.duration_ms != null ? row('dur', t('duration'), `${call.duration_ms} ms`) : null}
          </div>
          {args.length > 0 ? (
            <div className="space-y-1.5">
              <p className="text-muted-foreground text-xs font-medium uppercase tracking-wider">{t('inputs')}</p>
              <div className="bg-muted/50 space-y-1.5 rounded-lg p-3">
                {args.map((a, i) => row(`${a.key}${i}`, a.key, a.value))}
              </div>
            </div>
          ) : null}
          {body ? (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <p className="text-muted-foreground text-xs font-medium uppercase tracking-wider">{call.error ? t('error') : t('result')}</p>
                <CopyIcon text={body} label={t('copy')} />
              </div>
              <pre className="bg-muted/50 max-h-60 overflow-auto rounded-lg p-3 text-xs break-words whitespace-pre-wrap">{body}</pre>
            </div>
          ) : null}
        </div>
        <DialogFooter className="m-0 rounded-none px-4 py-3">
          <CopyAllButton text={all} label={t('copyAll')} done={t('copied')} />
          <Button onClick={onClose}>{t('close')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CopyAllButton({ text, label, done }: { text: string; label: string; done: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      type="button"
      variant="outline"
      onClick={() => {
        void navigator.clipboard.writeText(text).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        });
      }}
    >
      {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
      {copied ? done : label}
    </Button>
  );
}
