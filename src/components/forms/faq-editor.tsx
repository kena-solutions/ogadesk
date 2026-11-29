'use client';

import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import type { FormSettings } from '@/lib/forms/types';

type Chat = NonNullable<FormSettings['chat']>;
type Faq = NonNullable<Chat['faqs']>[number];

const MAX_FAQS = 30;
const newId = () => `faq_${Math.random().toString(36).slice(2, 10)}`;

/** The widget's Help tab: questions and answers visitors can read before chatting. */
export function FaqEditor({
  chat,
  canEdit,
  onChange,
}: {
  chat: Partial<Chat>;
  canEdit: boolean;
  onChange: (patch: Partial<Chat>) => void;
}) {
  const t = useTranslations('Forms.support');
  const faqs: Faq[] = chat.faqs ?? [];
  const set = (next: Faq[]) => onChange({ faqs: next });
  const patch = (i: number, p: Partial<Faq>) =>
    set(faqs.map((f, j) => (j === i ? { ...f, ...p } : f)));
  const move = (i: number, d: -1 | 1) => {
    const j = i + d;
    if (j < 0 || j >= faqs.length) return;
    const next = [...faqs];
    [next[i], next[j]] = [next[j], next[i]];
    set(next);
  };

  const enabled = chat.showFaq !== false;

  return (
    <div className="space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <Label className="text-sm font-medium">{t('faqTitle')}</Label>
          <p className="text-muted-foreground text-xs">{t('faqHint')}</p>
        </div>
        <Switch
          aria-label={t('faqShow')}
          disabled={!canEdit}
          checked={enabled}
          onCheckedChange={(on) => onChange({ showFaq: on })}
        />
      </div>
      {!enabled ? (
        <p className="border-border text-muted-foreground rounded-lg border border-dashed px-3 py-2 text-xs">
          {t('faqHidden', { count: faqs.length })}
        </p>
      ) : null}
      {enabled
        ? faqs.map((f, i) => (
            <div
              key={f.id}
              className="border-border space-y-2 rounded-lg border p-2.5"
            >
              <Input
                disabled={!canEdit}
                value={f.question}
                maxLength={200}
                placeholder={t('faqQuestion')}
                aria-label={t('faqQuestion')}
                onChange={(e) => patch(i, { question: e.target.value })}
              />
              <textarea
                disabled={!canEdit}
                value={f.answer}
                maxLength={2000}
                rows={3}
                placeholder={t('faqAnswer')}
                aria-label={t('faqAnswer')}
                onChange={(e) => patch(i, { answer: e.target.value })}
                className="border-border bg-muted text-foreground w-full rounded-lg border px-2 py-1.5 text-sm disabled:opacity-60"
              />
              <div className="flex items-center gap-2">
                <Input
                  disabled={!canEdit}
                  value={f.category ?? ''}
                  maxLength={40}
                  placeholder={t('faqCategory')}
                  aria-label={t('faqCategory')}
                  onChange={(e) =>
                    patch(i, { category: e.target.value || undefined })
                  }
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  disabled={!canEdit || i === 0}
                  aria-label={t('faqUp')}
                  onClick={() => move(i, -1)}
                >
                  <ArrowUp className="size-4" />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  disabled={!canEdit || i === faqs.length - 1}
                  aria-label={t('faqDown')}
                  onClick={() => move(i, 1)}
                >
                  <ArrowDown className="size-4" />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  disabled={!canEdit}
                  aria-label={t('faqRemove')}
                  onClick={() => set(faqs.filter((_, j) => j !== i))}
                >
                  <Trash2 className="size-4" />
                </Button>
              </div>
            </div>
          ))
        : null}
      {enabled ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!canEdit || faqs.length >= MAX_FAQS}
          onClick={() =>
            set([...faqs, { id: newId(), question: '', answer: '' }])
          }
        >
          <Plus className="mr-1 size-4" />
          {t('faqAdd')}
        </Button>
      ) : null}
    </div>
  );
}
