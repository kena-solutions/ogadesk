'use client';

import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';
import { Globe, Link2, Loader2, Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { UrlInput } from '@/components/ui/url-input';
import { FileRejectedError, KNOWLEDGE_FILE_ACCEPT, extractFileText } from '@/lib/ai/knowledge-client';
import { faqSegments, mergePairs } from '@/lib/ai/ingest/faq-segments';
import { FAQ_IMPORT_MAX_PAGES, KNOWLEDGE_LIMITS } from '@/lib/ai/ingest/limits';
import type { QaPair } from '@/lib/ai/ingest/qa';

class ImportError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

/** Errors that would fail every remaining part too (no AI credits, AI paused, rate limit). */
const STOPS_IMPORT = [401, 402, 403, 429, 503];

/**
 * "Import from file / web page / website" for a Q&A source. Pairs are added to the editable list as each part is
 * read; nothing is saved until the source itself is saved.
 */
export function FaqImport({
  setPairs,
  onName,
  onBusyChange,
}: {
  setPairs: Dispatch<SetStateAction<QaPair[]>>;
  onName: (name: string) => void;
  onBusyChange: (busy: boolean) => void;
}) {
  const t = useTranslations('Agents.library.faqImport');
  const tLib = useTranslations('Agents.library');
  const [from, setFrom] = useState<null | 'url' | 'website'>(null);
  const [url, setUrl] = useState('');
  const [progress, setProgress] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => () => abortRef.current?.abort(), []);

  const call = async <T,>(body: Record<string, unknown>, signal: AbortSignal): Promise<T> => {
    const res = await fetch('/api/ai/knowledge/faq', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new ImportError(data.error ?? t('failed'), res.status);
    return data as T;
  };

  const run = async (job: (signal: AbortSignal, add: (pairs: QaPair[]) => void, fail: (err: unknown) => void) => Promise<void>) => {
    const controller = new AbortController();
    abortRef.current = controller;
    onBusyChange(true);
    setProgress(t('reading'));
    const seen = new Set<string>();
    let failed: unknown = null;
    const add = (pairs: QaPair[]) => {
      for (const p of pairs) seen.add(p.question.toLowerCase());
      setPairs((current) => mergePairs(current, pairs, KNOWLEDGE_LIMITS.maxQaPairs));
    };
    // One part failing keeps the rest going, unless every later part would fail the same way.
    const fail = (err: unknown) => {
      if (controller.signal.aborted || (err instanceof ImportError && STOPS_IMPORT.includes(err.status))) throw err;
      failed = err;
    };
    try {
      await job(controller.signal, add, fail);
      if (seen.size > 0) toast.success(t('done', { count: seen.size }));
      else if (!failed) toast.info(t('none'));
      if (failed) toast.error(failed instanceof ImportError ? failed.message : t('failed'));
    } catch (err) {
      if (!controller.signal.aborted) toast.error(err instanceof ImportError ? err.message : t('failed'));
    } finally {
      setProgress(null);
      onBusyChange(false);
    }
  };

  const extract = async (
    text: string,
    signal: AbortSignal,
    add: (pairs: QaPair[]) => void,
    fail: (err: unknown) => void,
    label: (part: number, parts: number) => string | null,
  ) => {
    const parts = faqSegments(text);
    for (const [i, part] of parts.entries()) {
      signal.throwIfAborted();
      const message = label(i + 1, parts.length);
      if (message) setProgress(message);
      try {
        add((await call<{ pairs: QaPair[] }>({ action: 'extract', text: part }, signal)).pairs);
      } catch (err) {
        fail(err);
      }
    }
  };

  const importFile = (file: File) =>
    run(async (signal, add, fail) => {
      let text: string;
      try {
        text = await extractFileText(file);
      } catch (err) {
        const reason = err instanceof FileRejectedError ? err.reason : 'unreadable';
        throw new ImportError(
          {
            type: tLib('fileTypeError'),
            size: tLib('fileSizeError', { mb: KNOWLEDGE_LIMITS.maxFileBytes / 1024 / 1024 }),
            empty: tLib('fileEmptyError'),
            unreadable: tLib('fileUnreadableError'),
          }[reason],
          400,
        );
      }
      onName(file.name.replace(/\.[^.]+$/, ''));
      await extract(text, signal, add, fail, (part, parts) => t('part', { part, parts }));
    });

  const importUrl = () =>
    run(async (signal, add, fail) => {
      const urls =
        from === 'website' ? (await call<{ urls: string[] }>({ action: 'pages', url }, signal)).urls : [url];
      for (const [i, page] of urls.entries()) {
        signal.throwIfAborted();
        if (urls.length > 1) setProgress(t('page', { page: i + 1, pages: urls.length }));
        try {
          const { title, text } = await call<{ title: string | null; text: string }>({ action: 'read', url: page }, signal);
          if (!text.trim()) continue;
          if (i === 0 && title) onName(title);
          await extract(text, signal, add, fail, (part, parts) =>
            urls.length === 1 ? t('part', { part, parts }) : null,
          );
        } catch (err) {
          fail(err);
        }
      }
    });

  const busy = progress !== null;

  return (
    <div className="space-y-2 rounded-lg border border-dashed border-border p-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-muted-foreground">{t('label')}</span>
        <Button variant="outline" size="sm" disabled={busy} onClick={() => fileRef.current?.click()}>
          <Upload className="mr-1.5 h-4 w-4" /> {tLib('type.file')}
        </Button>
        <Button variant={from === 'url' ? 'secondary' : 'outline'} size="sm" disabled={busy} onClick={() => setFrom('url')}>
          <Link2 className="mr-1.5 h-4 w-4" /> {tLib('type.url')}
        </Button>
        <Button variant={from === 'website' ? 'secondary' : 'outline'} size="sm" disabled={busy} onClick={() => setFrom('website')}>
          <Globe className="mr-1.5 h-4 w-4" /> {tLib('type.website')}
        </Button>
        <input
          ref={fileRef}
          type="file"
          accept={KNOWLEDGE_FILE_ACCEPT}
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) void importFile(file);
          }}
        />
      </div>

      {from && !busy && (
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <UrlInput value={url} onChange={setUrl} placeholder={from === 'url' ? 'example.com/faq' : 'example.com'} />
          </div>
          <Button size="sm" onClick={() => (url.trim() ? void importUrl() : toast.error(tLib('urlRequired')))}>
            {t('run')}
          </Button>
        </div>
      )}

      {busy && (
        <div className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
          <Loader2 className="h-4 w-4 animate-spin" />
          <span className="flex-1">{progress}</span>
          <Button variant="ghost" size="sm" onClick={() => abortRef.current?.abort()}>
            {t('stop')}
          </Button>
        </div>
      )}

      <p className="text-xs text-muted-foreground">{t('hint', { pages: FAQ_IMPORT_MAX_PAGES })}</p>
    </div>
  );
}
