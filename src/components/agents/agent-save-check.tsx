'use client';

// Shown when saving a change to an agent that has Checks: try the unsaved setup on the saved questions first.
// Skippable ("Save without checking"); nothing is stored by the trial runs.

import { useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Loader2, TriangleAlert, CheckCircle2 } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import type { EvalResult, EvalStatus } from '@/lib/ai/evals';

export interface TrialCase {
  id: string;
  question: string;
}

const CONCURRENCY = 3;

export function AgentSaveCheck({
  cases,
  draft,
  onSave,
  onCancel,
}: {
  cases: TrialCase[];
  /** The editor's unsaved form. */
  draft: Record<string, unknown>;
  /** Go ahead and save (after or without checking). */
  onSave: () => void;
  onCancel: () => void;
}) {
  const t = useTranslations('Agents.saveCheck');
  const tc = useTranslations('Agents.checks');
  const [phase, setPhase] = useState<'ask' | 'running' | 'done'>('ask');
  const [results, setResults] = useState<Record<string, EvalResult>>({});
  const [failed, setFailed] = useState<string | null>(null);
  const stop = useRef(false);

  const run = async () => {
    setPhase('running');
    setFailed(null);
    stop.current = false;
    const queue = [...cases];
    const worker = async () => {
      for (let c = queue.shift(); c && !stop.current; c = queue.shift()) {
        const res = await fetch('/api/ai/evals/run', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ case_id: c.id, draft }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          // A provider or credit problem fails every check: stop and say so.
          stop.current = true;
          setFailed(data.error ?? tc('runFailed'));
          return;
        }
        setResults((r) => ({ ...r, [c.id]: data.result as EvalResult }));
      }
    };
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, cases.length) }, worker));
    setPhase('done');
  };

  const done = Object.keys(results).length;
  const same = Object.values(results).filter((r) => r.status === 'same').length;
  const changed = cases.filter((c) => results[c.id] && results[c.id].status !== 'same');

  return (
    <Dialog open onOpenChange={(o) => !o && phase !== 'running' && onCancel()}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('title')}</DialogTitle>
          <DialogDescription>
            {phase === 'ask' && t('ask', { count: cases.length })}
            {phase === 'running' && t('running', { done, total: cases.length })}
            {phase === 'done' && (failed ?? t('result', { ok: same, total: cases.length }))}
          </DialogDescription>
        </DialogHeader>

        {phase === 'done' && !failed && changed.length === 0 && (
          <p className="flex items-center gap-2 text-sm text-emerald-600 dark:text-emerald-400">
            <CheckCircle2 className="h-4 w-4" /> {t('allSame')}
          </p>
        )}
        {changed.length > 0 && (
          <ul className="space-y-2">
            {changed.map((c) => {
              const r = results[c.id];
              return (
                <li key={c.id} className="space-y-1 rounded-lg border border-border p-3 text-sm">
                  <p className="flex items-start gap-2 font-medium text-foreground">
                    <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
                    <span className="min-w-0">{c.question}</span>
                  </p>
                  <p className="text-xs text-muted-foreground">{tc(`status.${r.status as EvalStatus}`)}</p>
                  <p className="whitespace-pre-wrap rounded bg-muted/50 p-2 text-xs text-foreground">{r.reply?.trim() || tc('noReply')}</p>
                </li>
              );
            })}
          </ul>
        )}

        <DialogFooter>
          {phase === 'ask' && (
            <>
              <Button variant="ghost" onClick={onSave}>
                {t('saveWithout')}
              </Button>
              <Button onClick={() => void run()}>{t('runChecks')}</Button>
            </>
          )}
          {phase === 'running' && (
            <Button disabled>
              <Loader2 className="mr-2 h-4 w-4 animate-spin" /> {t('runningShort')}
            </Button>
          )}
          {phase === 'done' && (
            <>
              <Button variant="ghost" onClick={onCancel}>
                {t('keepEditing')}
              </Button>
              <Button onClick={onSave}>{changed.length > 0 || failed ? t('saveAnyway') : t('save')}</Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
