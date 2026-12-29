'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { ArrowUp, Loader2, Sparkles, X } from 'lucide-react';
import { toast } from 'sonner';

import { aiErrorKey } from '@/components/templates/ai-email-client';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

/**
 * "Draft with AI" (nothing written yet) or "Edit with AI" (there is a message): say what you want and the whole
 * template is filled in. `run` does the work and says whether it worked; nothing is submitted or sent.
 */
export function AiDraftBox({ hasContent, disabled, placeholder, successText, defaultOpen = false, className, run }: { hasContent: boolean; disabled?: boolean; placeholder: string; successText?: string; defaultOpen?: boolean; className?: string; run: (instruction: string) => Promise<{ ok: true } | { ok: false; error: string }> }) {
  const t = useTranslations('EmailEditor');
  const [open, setOpen] = useState(defaultOpen);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);

  async function go() {
    const instruction = text.trim();
    if (!instruction || busy) return;
    setBusy(true);
    const out = await run(instruction);
    setBusy(false);
    if (!out.ok) return void toast.error(t(aiErrorKey(out.error)));
    toast.success(successText ?? t('aiDrafted'));
    setText('');
    setOpen(false);
  }

  if (!open) {
    return (
      <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={() => setOpen(true)}>
        <Sparkles className="size-4" /> {hasContent ? t('aiEditWith') : t('aiDraftWith')}
      </Button>
    );
  }
  return (
    <div className={cn('bg-muted/50 flex items-center gap-1.5 rounded-lg border p-1.5', className)}>
      <Sparkles className="text-primary ml-1.5 size-4 shrink-0" />
      <input
        autoFocus={!defaultOpen}
        value={text}
        maxLength={500}
        disabled={busy}
        placeholder={placeholder}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') { e.preventDefault(); void go(); }
          if (e.key === 'Escape' && !busy) setOpen(false);
        }}
        className="h-8 min-w-0 flex-1 bg-transparent px-1 text-sm outline-none"
      />
      <button type="button" aria-label={t('aiFineApply')} disabled={busy || !text.trim()} onClick={() => void go()} className="bg-primary text-primary-foreground inline-flex size-8 items-center justify-center rounded-md disabled:opacity-50">
        {busy ? <Loader2 className="size-4 animate-spin" /> : <ArrowUp className="size-4" />}
      </button>
      <button type="button" aria-label={t('aiClose')} disabled={busy} onClick={() => setOpen(false)} className="text-muted-foreground hover:bg-muted inline-flex size-8 items-center justify-center rounded-md">
        <X className="size-4" />
      </button>
    </div>
  );
}
