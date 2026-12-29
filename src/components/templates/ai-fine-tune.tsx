'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Loader2, Sparkles } from 'lucide-react';
import { toast } from 'sonner';

import { aiErrorKey, askAiEmail } from '@/components/templates/ai-email-client';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Textarea } from '@/components/ui/textarea';
import { useTemplateParams } from '@/components/templates/params-context';
import type { BlocksDoc } from '@/lib/templates/blocks';

const CHIPS = ['aiChipShorter', 'aiChipFriendlier', 'aiChipButton'] as const;

/** The sparkles button in the block editor: say what to change and the AI rewrites the email. The caller applies it as one undoable step. */
export function AiFineTune({ doc, onApply, disabled }: { doc: BlocksDoc; onApply: (next: BlocksDoc) => void; disabled?: boolean }) {
  const t = useTranslations('EmailEditor');
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const { on, params, setSample, applyAi } = useTemplateParams();
  const empty = doc.blocks.length === 0;

  async function run() {
    if (!text.trim() || busy) return;
    setBusy(true);
    const out = await askAiEmail({ mode: 'refine', blocks: doc, instruction: text.trim(), category: on ? 'transactional' : 'marketing' });
    setBusy(false);
    if (!out.ok) return void toast.error(t(aiErrorKey(out.error)));
    for (const p of out.email.params) if (!params.some((x) => x.key === p.key)) setSample(p.key, p.sample);
    applyAi?.({ name: out.email.name, category: out.email.category });
    onApply(out.email.blocks);
    toast.success(t('aiFineDone'));
    setText('');
    setOpen(false);
  }

  return (
    <Popover open={open} onOpenChange={(o) => !busy && setOpen(o)}>
      <PopoverTrigger disabled={disabled || empty} aria-label={t('aiFine')} title={empty ? t('aiFineEmpty') : t('aiFine')} className="hover:bg-muted text-primary inline-flex h-8 items-center gap-1 rounded-lg border px-2 text-sm font-medium outline-none disabled:opacity-50">
        <Sparkles className="size-4" /> <span className="hidden sm:inline">{t('aiFine')}</span>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 space-y-3">
        <p className="text-sm font-medium">{t('aiFineTitle')}</p>
        <Textarea value={text} maxLength={2000} rows={3} autoFocus placeholder={t('aiFinePlaceholder')} disabled={busy} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void run(); }} />
        <div className="flex flex-wrap gap-1.5">
          {CHIPS.map((c) => (
            <button key={c} type="button" disabled={busy} onClick={() => setText(t(c))} className="hover:bg-muted rounded-full border px-2.5 py-1 text-xs disabled:opacity-50">{t(c)}</button>
          ))}
        </div>
        <div className="flex items-center justify-between gap-2">
          <p className="text-muted-foreground text-xs">{t('aiFineNote')}</p>
          <Button type="button" size="sm" disabled={busy || !text.trim()} onClick={() => void run()}>
            {busy ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />} {busy ? t('aiFineWorking') : t('aiFineApply')}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
