'use client';

// Answers drafted from chats a teammate took over. Review & add opens the usual Q&A dialog with the draft filled
// in (edit it freely); nothing reaches the knowledge library until it is saved there.

import { useCallback, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Lightbulb, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { AddSourceDialog } from './add-source-dialog';

interface Suggestion {
  id: string;
  question: string;
  suggested_answer: string;
  agent_id: string | null;
  conversation_id: string | null;
}

export function AiSuggestions({ agentName }: { agentName: (id: string | null) => string }) {
  const t = useTranslations('Agents.insights.suggestions');
  const [items, setItems] = useState<Suggestion[]>([]);
  const [reviewing, setReviewing] = useState<Suggestion | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/ai/suggestions', { cache: 'no-store' });
      const json = res.ok ? await res.json() : null;
      setItems((json?.suggestions ?? []) as Suggestion[]);
    } catch {
      setItems([]);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const decide = async (s: Suggestion, status: 'accepted' | 'dismissed') => {
    const res = await fetch(`/api/ai/suggestions/${s.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status }),
    });
    if (!res.ok) toast.error(t('failed'));
    void load();
  };

  if (items.length === 0) return null;

  return (
    <section className="space-y-2">
      <h3 className="flex items-center gap-1.5 text-sm font-medium text-foreground">
        <Lightbulb className="h-4 w-4 text-muted-foreground" /> {t('title')}
      </h3>
      <p className="text-xs text-muted-foreground">{t('hint')}</p>
      <ul className="divide-y divide-border rounded-xl border border-border">
        {items.map((s) => (
          <li key={s.id} className="flex items-start justify-between gap-3 px-3 py-2.5 text-sm">
            <div className="min-w-0">
              <p className="truncate text-foreground">{s.question}</p>
              <p className="line-clamp-2 text-xs text-muted-foreground">{s.suggested_answer}</p>
              <p className="mt-0.5 text-xs text-muted-foreground">{agentName(s.agent_id)}</p>
            </div>
            <div className="flex shrink-0 gap-1.5">
              <Button size="sm" variant="ghost" onClick={() => void decide(s, 'dismissed')}>
                {t('dismiss')}
              </Button>
              <Button size="sm" variant="outline" onClick={() => setReviewing(s)}>
                <Plus className="mr-1.5 h-4 w-4" /> {t('review')}
              </Button>
            </div>
          </li>
        ))}
      </ul>

      <AddSourceDialog
        open={reviewing !== null}
        onOpenChange={(o) => !o && setReviewing(null)}
        initialQuestion={reviewing?.question}
        initialAnswer={reviewing?.suggested_answer}
        onCreated={() => {
          const s = reviewing;
          setReviewing(null);
          if (s) void decide(s, 'accepted');
        }}
      />
    </section>
  );
}
