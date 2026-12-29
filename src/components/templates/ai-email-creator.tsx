'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { ArrowLeft, HeartHandshake, Loader2, Megaphone, Receipt, Sparkles, type LucideIcon } from 'lucide-react';
import { toast } from 'sonner';

import { aiErrorKey, askAiEmail } from '@/components/templates/ai-email-client';
import type { PickedContent } from '@/components/templates/email-gallery';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { EMAIL_CATEGORIES, EMAIL_KINDS, MAX_PROMPT, type EmailCategory } from '@/lib/templates/ai-email-kinds';
import { cn } from '@/lib/utils';

const ICON: Record<EmailCategory, LucideIcon> = { transactional: Receipt, marketing: Megaphone, relationship: HeartHandshake };
type Step = 'category' | 'kind' | 'prompt' | 'working';

/**
 * "Create with AI", full screen: pick the kind of email, then describe it. The kind you pick shapes the AI's instructions
 * and the hint in the box; the result opens in the drag-and-drop editor.
 */
export function AiEmailCreator({ onBack, onDone }: { onBack: () => void; onDone: (c: PickedContent) => void }) {
  const t = useTranslations('EmailEditor');
  const [step, setStep] = useState<Step>('category');
  const [category, setCategory] = useState<EmailCategory | null>(null);
  const [kind, setKind] = useState<string | null>(null);
  const [prompt, setPrompt] = useState('');

  const kindLabel = kind ? t(`aiKind_${kind}`) : null;
  function back() {
    if (step === 'category') return onBack();
    if (step === 'kind') return setStep('category');
    setStep(kind ? 'kind' : 'category');
  }

  async function generate() {
    if (!prompt.trim()) return;
    setStep('working');
    const out = await askAiEmail({ mode: 'create', kind, prompt: prompt.trim(), category: category === 'transactional' ? 'transactional' : 'marketing' });
    if (!out.ok) {
      toast.error(t(aiErrorKey(out.error)));
      return setStep('prompt'); // the description stays, nothing is lost
    }
    onDone({ editor: 'blocks', html: '', blocks: out.email.blocks, name: out.email.name, subject: out.email.subject, previewText: out.email.previewText, category: out.email.category, params: out.email.params });
  }

  return (
    <div role="dialog" aria-modal="true" aria-label={t('aiTitle')} className="bg-background fixed inset-0 z-50 flex flex-col">
      <header className="flex items-center gap-3 border-b px-4 py-2">
        <Button type="button" variant="ghost" size="sm" disabled={step === 'working'} onClick={back}>
          <ArrowLeft className="size-4" /> {t('fsBack')}
        </Button>
        <h1 className="flex items-center gap-2 font-medium"><Sparkles className="text-primary size-4" /> {t('aiTitle')}</h1>
      </header>

      <div className="flex-1 overflow-auto p-6">
        <div className="mx-auto max-w-3xl space-y-6">
          {step === 'category' ? (
            <>
              <h2 className="text-xl font-semibold">{t('aiStepCategory')}</h2>
              <div className="grid gap-3 sm:grid-cols-3">
                {EMAIL_CATEGORIES.map((c) => {
                  const Icon = ICON[c];
                  return (
                    <button key={c} type="button" onClick={() => (setCategory(c), setStep('kind'))} className="hover:border-primary hover:bg-primary/5 space-y-2 rounded-xl border p-5 text-left transition-colors">
                      <Icon className="text-primary size-6" />
                      <p className="font-medium">{t(`aiCat_${c}`)}</p>
                      <p className="text-muted-foreground text-sm">{t(`aiCatDesc_${c}`)}</p>
                    </button>
                  );
                })}
              </div>
              <button type="button" onClick={() => (setCategory(null), setKind(null), setStep('prompt'))} className="text-muted-foreground hover:text-foreground text-sm underline">{t('aiKindOther')}</button>
            </>
          ) : null}

          {step === 'kind' && category ? (
            <>
              <h2 className="text-xl font-semibold">{t(`aiCat_${category}`)}: {t('aiStepKind')}</h2>
              <div className="grid gap-2 sm:grid-cols-2">
                {EMAIL_KINDS.filter((k) => k.category === category).map((k) => (
                  <button key={k.id} type="button" onClick={() => (setKind(k.id), setStep('prompt'))} className="hover:border-primary hover:bg-primary/5 rounded-xl border px-4 py-3 text-left font-medium transition-colors">
                    {t(`aiKind_${k.id}`)}
                  </button>
                ))}
                <button type="button" onClick={() => (setKind(null), setStep('prompt'))} className="text-muted-foreground hover:border-primary rounded-xl border border-dashed px-4 py-3 text-left transition-colors">
                  {t('aiKindOther')}
                </button>
              </div>
            </>
          ) : null}

          {step === 'prompt' ? (
            <>
              <div className="space-y-1">
                <h2 className="text-xl font-semibold">{t('aiStepPrompt')}</h2>
                {kindLabel ? <span className="bg-primary/10 text-primary inline-block rounded-full px-3 py-0.5 text-sm font-medium">{t(`aiCat_${category ?? 'transactional'}`)} · {kindLabel}</span> : null}
              </div>
              <Textarea
                autoFocus rows={8} value={prompt} maxLength={MAX_PROMPT}
                placeholder={kindLabel ? t('aiPlaceholder', { type: kindLabel }) : t('aiPlaceholderOther')}
                onChange={(e) => setPrompt(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void generate(); }}
                className="text-base"
              />
              <div className="flex items-center justify-between gap-3">
                <p className="text-muted-foreground text-xs">{t('aiNote')}</p>
                <Button type="button" size="lg" disabled={!prompt.trim()} onClick={() => void generate()}>
                  <Sparkles className="size-4" /> {t('aiGenerate')}
                </Button>
              </div>
            </>
          ) : null}

          {step === 'working' ? (
            <div className={cn('flex flex-col items-center gap-4 py-24 text-center')}>
              <Loader2 className="text-primary size-8 animate-spin" />
              <p className="text-lg font-medium">{t('aiWorking')}</p>
              <p className="text-muted-foreground max-w-sm text-sm">{t('aiWorkingNote')}</p>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
