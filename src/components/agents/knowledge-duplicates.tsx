'use client';

import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { agentsLosing, copyId, defaultRemovals, type PairGroup } from '@/lib/ai/ingest/dedupe';

interface DocumentCopy {
  documentId: string;
  title: string;
  sourceName: string;
  type: string;
  editable: boolean;
  agentIds: string[];
}

interface Scan {
  pairs: PairGroup[];
  documents: DocumentCopy[][];
  agents: Record<string, string>;
  capped: boolean;
}

function call(body: unknown) {
  return fetch('/api/ai/knowledge/duplicates', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

/** Identical documents: tick the extra ones no agent would miss. */
function defaultDocuments(groups: DocumentCopy[][]): string[] {
  return groups.flatMap((g) => {
    const [keeper, ...rest] = [...g].sort(
      (a, b) => Number(a.editable) - Number(b.editable) || b.agentIds.length - a.agentIds.length,
    );
    return rest.filter((d) => d.editable && d.agentIds.every((id) => keeper.agentIds.includes(id))).map((d) => d.documentId);
  });
}

/** Review repeated knowledge and remove the copies you tick. */
export function KnowledgeDuplicates({
  open,
  onOpenChange,
  onChanged,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onChanged: () => void;
}) {
  const t = useTranslations('Agents.library.dupes');
  const [scan, setScan] = useState<Scan | null>(null);
  // Copy ids of ticked Q&A pairs and ids of ticked documents.
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setScan(null);
    try {
      const res = await call({ action: 'scan' });
      if (!res.ok) throw new Error('scan failed');
      const data = (await res.json()) as Scan;
      setTicked(new Set([...defaultRemovals(data.pairs), ...defaultDocuments(data.documents)]));
      setScan(data);
    } catch {
      toast.error(t('failed'));
      onOpenChange(false);
    }
  }, [t, onOpenChange]);

  useEffect(() => {
    if (open) void load();
  }, [open, load]);

  const toggle = (id: string, on: boolean) =>
    setTicked((cur) => {
      const next = new Set(cur);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  // Removing every copy would lose the answer altogether.
  const emptied =
    !!scan &&
    (scan.pairs.some((g) => g.copies.every((c) => ticked.has(copyId(c)))) ||
      scan.documents.some((g) => g.every((d) => ticked.has(d.documentId))));

  const remove = async () => {
    if (!scan) return;
    const pairs = scan.pairs
      .flatMap((g) => g.copies)
      .filter((c) => ticked.has(copyId(c)))
      .map(({ documentId, index, question, answer }) => ({ documentId, index, question, answer }));
    const documents = scan.documents
      .flat()
      .filter((d) => ticked.has(d.documentId))
      .map((d) => d.documentId);
    setBusy(true);
    try {
      const res = await call({ action: 'remove', pairs, documents });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return void toast.error(data.error ?? t('failed'));
      if (data.removed > 0) toast.success(t('removed', { count: data.removed }));
      if (data.skipped > 0) toast.error(t('skipped', { count: data.skipped }));
      onChanged();
      await load();
    } catch {
      toast.error(t('failed'));
    } finally {
      setBusy(false);
    }
  };

  const names = (ids: string[]) => ids.map((id) => scan?.agents[id] ?? '').join(', ');

  return (
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t('title')}</DialogTitle>
          <DialogDescription>{t('desc')}</DialogDescription>
        </DialogHeader>

        {!scan ? (
          <div className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> {t('scanning')}
          </div>
        ) : scan.pairs.length === 0 && scan.documents.length === 0 ? (
          <p className="py-8 text-center text-sm text-muted-foreground">{t('none')}</p>
        ) : (
          <div className="space-y-3">
            {scan.capped && <p className="text-xs text-muted-foreground">{t('capped')}</p>}
            {scan.pairs.map((group) => (
              <div key={copyId(group.copies[0])} className="space-y-2 rounded-lg border border-border p-3">
                <p className="text-xs font-medium text-muted-foreground">{t(group.kind)}</p>
                {group.copies.map((c) => {
                  const id = copyId(c);
                  const losing = agentsLosing(c, group.copies, new Set([...ticked, id]));
                  return (
                    <label key={id} className="flex items-start gap-2 text-sm">
                      <Checkbox
                        checked={ticked.has(id)}
                        onCheckedChange={(on) => toggle(id, on === true)}
                        disabled={!c.editable || busy}
                      />
                      <span className="min-w-0 space-y-0.5">
                        <span className="block font-medium text-foreground">{c.question}</span>
                        <span className="block whitespace-pre-line text-muted-foreground">{c.answer}</span>
                        <span className="block text-xs text-muted-foreground">{c.sourceName}</span>
                        {!c.editable && <span className="block text-xs text-muted-foreground">{t('noAccess')}</span>}
                        {c.editable && losing.length > 0 && (
                          <span className="block text-xs text-amber-600">{t('losing', { agents: names(losing) })}</span>
                        )}
                      </span>
                    </label>
                  );
                })}
              </div>
            ))}
            {scan.documents.map((group) => (
              <div key={group[0].documentId} className="space-y-2 rounded-lg border border-border p-3">
                <p className="text-xs font-medium text-muted-foreground">{t('pages')}</p>
                {group.map((d) => {
                  const kept = group.filter((o) => o !== d && !ticked.has(o.documentId)).flatMap((o) => o.agentIds);
                  const losing = d.agentIds.filter((a) => !kept.includes(a));
                  const web = d.type === 'url' || d.type === 'website';
                  return (
                    <label key={d.documentId} className="flex items-start gap-2 text-sm">
                      <Checkbox
                        checked={ticked.has(d.documentId)}
                        onCheckedChange={(on) => toggle(d.documentId, on === true)}
                        disabled={!d.editable || busy}
                      />
                      <span className="min-w-0 space-y-0.5">
                        <span className="block break-words font-medium text-foreground">{d.title}</span>
                        <span className="block text-xs text-muted-foreground">{d.sourceName}</span>
                        {!d.editable && (
                          <span className="block text-xs text-muted-foreground">{web ? t('webNote') : t('noAccess')}</span>
                        )}
                        {d.editable && losing.length > 0 && (
                          <span className="block text-xs text-amber-600">{t('losing', { agents: names(losing) })}</span>
                        )}
                      </span>
                    </label>
                  );
                })}
              </div>
            ))}
          </div>
        )}

        <DialogFooter className="items-center">
          {emptied && <p className="mr-auto text-xs text-destructive">{t('keepOne')}</p>}
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={busy}>
            {t('close')}
          </Button>
          {scan && ticked.size > 0 && (
            <Button variant="destructive" onClick={remove} disabled={busy || emptied}>
              {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {t('remove', { count: ticked.size })}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
