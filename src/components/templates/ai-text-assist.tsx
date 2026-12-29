'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { ArrowUp, Loader2, Sparkles } from 'lucide-react';
import { toast } from 'sonner';

import { aiErrorKey, askAiText } from '@/components/templates/ai-email-client';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';

/** What each quick choice asks the AI; the writer is told in English whatever the language of the email. */
const QUICK = {
  rephrase: 'Rephrase this text. Keep the meaning and the length about the same.',
  fix: 'Fix spelling, grammar and punctuation mistakes. Change nothing else.',
  shorter: 'Make this text shorter and clearer. Keep the important details.',
} as const;

/**
 * "Use AI" for one text: pick Rephrase, Fix mistakes, Shorter, Translate or write a new one, or say what you want.
 * `getText` reads the text when asked; `onApply` puts the answer in (the caller makes it one undo step).
 */
export function AiTextAssist({ getText, onApply, disabled, className, endpoint }: { getText: () => string; onApply: (text: string) => void; disabled?: boolean; className?: string; /** The writer to ask; the email one by default. */ endpoint?: string }) {
  const t = useTranslations('EmailEditor');
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);

  async function run(instruction: string) {
    if (!instruction.trim() || busy) return;
    setBusy(true);
    const out = await askAiText({ text: getText(), instruction: instruction.trim() }, endpoint);
    setBusy(false);
    if (!out.ok) return void toast.error(t(aiErrorKey(out.error)));
    onApply(out.text);
    toast.success(t('aiTextDone'));
    setText('');
    setOpen(false);
  }

  const chip = 'hover:bg-muted rounded-full border px-2.5 py-1 text-xs disabled:opacity-50';
  return (
    <Popover open={open} onOpenChange={(o) => !busy && setOpen(o)}>
      <PopoverTrigger
        disabled={disabled}
        onPointerDown={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.preventDefault()}
        className={cn('text-primary inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-xs font-medium outline-none disabled:opacity-50', className)}
      >
        <Sparkles className="size-3.5" /> {t('aiUse')}
      </PopoverTrigger>
      <PopoverContent align="start" className="w-96 max-w-[90vw] space-y-2.5" data-inline-toolbar>
        <div className="flex items-center gap-1.5">
          <input
            autoFocus
            value={text}
            maxLength={500}
            disabled={busy}
            placeholder={t('aiTextPlaceholder')}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void run(text); } }}
            className="border-input bg-background h-9 min-w-0 flex-1 rounded-lg border px-3 text-sm outline-none focus-visible:ring-2"
          />
          <button type="button" aria-label={t('aiFineApply')} disabled={busy || !text.trim()} onClick={() => void run(text)} className="bg-primary text-primary-foreground inline-flex size-9 items-center justify-center rounded-lg disabled:opacity-50">
            {busy ? <Loader2 className="size-4 animate-spin" /> : <ArrowUp className="size-4" />}
          </button>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <button type="button" disabled={busy} className={chip} onClick={() => void run(QUICK.rephrase)}>{t('aiTextRephrase')}</button>
          <button type="button" disabled={busy} className={chip} onClick={() => void run(QUICK.fix)}>{t('aiTextFix')}</button>
          <button type="button" disabled={busy} className={chip} onClick={() => void run(QUICK.shorter)}>{t('aiTextShorter')}</button>
          <button type="button" disabled={busy} className={chip} onClick={() => setText(t('aiTextTranslateTo'))}>{t('aiTextTranslate')}</button>
          <button type="button" disabled={busy} className={cn(chip, 'text-primary flex items-center gap-1')} onClick={() => setText(t('aiTextWriteAbout'))}><Sparkles className="size-3" /> {t('aiTextGenerate')}</button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
