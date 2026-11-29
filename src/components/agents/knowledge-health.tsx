'use client';

// A short banner above the knowledge library when search is not working at full strength: embeddings are off or
// broken, documents are still keyword-only, or sources failed / fell behind. Nothing renders when all is well.

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { AlertTriangle, Loader2, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';

export interface KnowledgeHealthData {
  documents: number;
  keyword_only_documents: number;
  failed_sources: number;
  stale_sources: number;
  embedder: 'own' | 'platform' | 'none' | 'broken';
}

/** The lines to show, as translation keys with values. Pure, so it is easy to test. */
export function healthIssues(h: KnowledgeHealthData): { key: string; count?: number }[] {
  const out: { key: string; count?: number }[] = [];
  if (h.documents === 0 && h.keyword_only_documents === 0) return out;
  if (h.embedder === 'broken') out.push({ key: 'keyBroken' });
  else if (h.embedder === 'none') out.push({ key: 'keywordOnly' });
  else if (h.keyword_only_documents > 0) out.push({ key: 'catchingUp', count: h.keyword_only_documents });
  if (h.failed_sources > 0) out.push({ key: 'failed', count: h.failed_sources });
  if (h.stale_sources > 0) out.push({ key: 'stale', count: h.stale_sources });
  return out;
}

export function KnowledgeHealth({
  refreshKey,
  onReindex,
  reindexing,
}: {
  /** Changes when the source list reloads, so the banner follows it. */
  refreshKey: unknown;
  onReindex: () => void;
  reindexing: boolean;
}) {
  const t = useTranslations('Agents.library.health');
  const [data, setData] = useState<KnowledgeHealthData | null>(null);

  useEffect(() => {
    let cancelled = false;
    void fetch('/api/ai/knowledge/health', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => !cancelled && setData(j as KnowledgeHealthData | null))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [refreshKey]);

  const issues = data ? healthIssues(data) : [];
  if (issues.length === 0) return null;
  const canReindex = data?.embedder === 'own' || data?.embedder === 'platform';

  return (
    <div className="flex items-start gap-3 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2.5 text-sm">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
      <ul className="min-w-0 flex-1 space-y-0.5 text-foreground">
        {issues.map((i) => (
          <li key={i.key}>{t(i.key, { count: i.count ?? 0 })}</li>
        ))}
      </ul>
      {canReindex && (data?.keyword_only_documents ?? 0) > 0 && (
        <Button size="sm" variant="outline" onClick={onReindex} disabled={reindexing}>
          {reindexing ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-1.5 h-4 w-4" />}
          {t('fixNow')}
        </Button>
      )}
    </div>
  );
}
