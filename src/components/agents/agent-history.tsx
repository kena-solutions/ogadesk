'use client';

// "History": the agent's earlier setups (written before each change to its instructions, persona, model, knowledge or
// reply settings). Restore puts one back; the current setup is saved first, so a restore can be undone too.

import { useCallback, useEffect, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { History, Loader2, RotateCcw } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { memberLabel } from '@/lib/account/members';
import { diffFields, pickSnapshot, type AgentSnapshot, type VersionField } from '@/lib/ai/versions';
import type { AgentDto } from '@/lib/ai/agents-client';
import type { AccountMember } from '@/types';

interface VersionDto {
  id: string;
  created_at: string;
  created_by: string | null;
  snapshot: AgentSnapshot;
}

/** The labels people see: related fields are grouped. */
const GROUPS: Record<string, string> = {
  system_prompt: 'instructions',
  persona_gender: 'persona',
  persona_tone: 'persona',
  persona_behaviour: 'persona',
  persona_avoid: 'persona',
  persona_never: 'persona',
  model: 'model',
  name: 'name',
  description: 'description',
  reply_mode: 'replies',
  auto_reply_max_per_conversation: 'replies',
  monthly_token_cap: 'replies',
  knowledge_mode: 'knowledge',
  source_ids: 'knowledge',
  channels: 'channels',
  routing: 'routing',
  router: 'routing',
};

export function AgentHistory({
  agent,
  members,
  onRestored,
}: {
  agent: AgentDto;
  members: AccountMember[];
  onRestored: (agent: AgentDto) => void;
}) {
  const t = useTranslations('Agents.history');
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const [versions, setVersions] = useState<VersionDto[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetch(`/api/ai/agents/${agent.id}/versions`, { cache: 'no-store' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) toast.error(data.error ?? t('loadFailed'));
    setVersions(res.ok ? (data.versions ?? []) : []);
  }, [agent.id, t]);

  useEffect(() => {
    if (open) void load();
  }, [open, load]);

  const restore = async (v: VersionDto) => {
    if (!window.confirm(t('restoreConfirm'))) return;
    setBusy(v.id);
    try {
      const res = await fetch(`/api/ai/agents/${agent.id}/versions/${v.id}/restore`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return void toast.error(data.error ?? t('restoreFailed'));
      toast.success(t('restored'));
      onRestored({ ...agent, ...data.agent, source_count: agent.source_count } as AgentDto);
      await load();
    } finally {
      setBusy(null);
    }
  };

  const who = (id: string | null) => {
    const m = id ? members.find((x) => x.user_id === id) : null;
    return m ? memberLabel(m) : t('someone');
  };
  const when = (iso: string) => new Date(iso).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' });
  const current = pickSnapshot(agent as unknown as Record<string, unknown>, agent.source_ids ?? []);

  return (
    <>
      <Button variant="ghost" size="sm" onClick={() => setOpen(true)}>
        <History className="mr-1.5 h-4 w-4" /> {t('button')}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>{t('title')}</DialogTitle>
          </DialogHeader>
          {!versions ? (
            <Loader2 className="mx-auto my-6 h-5 w-5 animate-spin text-primary" />
          ) : versions.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">{t('empty')}</p>
          ) : (
            <ul className="space-y-3">
              {versions.map((v, i) => {
                // What this edit changed: the setup before it against the setup after it (the next newer version, or now).
                const after: AgentSnapshot = i === 0 ? { ...current, source_ids: agent.source_ids ?? v.snapshot.source_ids } : versions[i - 1].snapshot;
                const changed = Array.from(new Set(diffFields(v.snapshot, after).map((f) => GROUPS[f as VersionField | 'source_ids'])));
                const promptChanged = v.snapshot.system_prompt !== after.system_prompt;
                return (
                  <li key={v.id} className="space-y-2 rounded-lg border border-border p-3 text-sm">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="font-medium text-foreground">{when(v.created_at)}</p>
                        <p className="text-xs text-muted-foreground">
                          {t('editedBy', { name: who(v.created_by) })}
                          {changed.length > 0 && ` · ${t('changed', { fields: changed.map((c) => t(`field.${c}`)).join(', ') })}`}
                        </p>
                      </div>
                      <Button size="sm" variant="outline" disabled={!!busy} onClick={() => void restore(v)}>
                        {busy === v.id ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <RotateCcw className="mr-1.5 h-4 w-4" />}
                        {t('restore')}
                      </Button>
                    </div>
                    {promptChanged && (
                      <details className="text-xs">
                        <summary className="cursor-pointer text-primary">{t('seeInstructions')}</summary>
                        <div className="mt-2 grid gap-2 sm:grid-cols-2">
                          <div>
                            <p className="mb-1 font-medium text-muted-foreground">{t('before')}</p>
                            <p className="max-h-40 overflow-y-auto whitespace-pre-wrap rounded bg-muted/50 p-2 text-foreground">{String(v.snapshot.system_prompt ?? '') || t('empty_text')}</p>
                          </div>
                          <div>
                            <p className="mb-1 font-medium text-muted-foreground">{t('after')}</p>
                            <p className="max-h-40 overflow-y-auto whitespace-pre-wrap rounded bg-muted/50 p-2 text-foreground">{String(after.system_prompt ?? '') || t('empty_text')}</p>
                          </div>
                        </div>
                      </details>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
