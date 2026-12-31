'use client';

// What this agent's AI may do in a chat, and which integrations it may use: a list to tick, each showing its tools.

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { ChevronDown, Loader2 } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';
import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/hooks/use-auth';
import { isFeatureEnabled } from '@/lib/features/use-cases';
import { CRM_ACTIONS, CRM_ACTION_IDS, type AgentActions, type CrmActionId } from '@/lib/ai/tools/crm-actions';
import type { Tag } from '@/types';
import type { AgentDto } from '@/lib/ai/agents-client';

interface IntegrationLite {
  id: string;
  name: string;
  kind: string;
  status: string;
  config?: { builtin?: string };
  tools: { id: string; name: string; title: string | null; kind: 'read' | 'action'; enabled: boolean; auto_approve: boolean }[];
}

export function AgentTools({ agent, canEdit, onSaved }: { agent: AgentDto; canEdit: boolean; onSaved: (a: AgentDto) => void }) {
  const t = useTranslations('Agents.tools');
  const { useCases } = useAuth();
  const [actions, setActions] = useState<AgentActions | null>(agent.actions ?? null);
  const [tags, setTags] = useState<Tag[]>([]);
  const [items, setItems] = useState<IntegrationLite[] | null>(null);
  const [enabled, setEnabled] = useState(true);
  // null until the list has loaded: an agent still on "all integrations" shows every one of them ticked.
  const [selected, setSelected] = useState<Set<string> | null>(agent.tool_integrations ? new Set(agent.tool_integrations) : null);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    fetch('/api/integrations', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error())))
      .then((j: { integrations?: IntegrationLite[]; usage?: { enabled: boolean } }) => {
        const list = j.integrations ?? [];
        setItems(list);
        setEnabled(j.usage?.enabled !== false);
        // "All" never included OgaDesk, so it starts unticked.
        setSelected((cur) => cur ?? new Set(list.filter((i) => i.config?.builtin !== 'ogadesk').map((i) => i.id)));
      })
      .catch(() => setItems([]));
  }, []);

  useEffect(() => {
    let alive = true;
    void createClient()
      .from('tags')
      .select('*')
      .order('name')
      .then(({ data }) => alive && setTags((data ?? []) as Tag[]));
    return () => {
      alive = false;
    };
  }, []);

  // Actions are on unless switched off; an entry only exists when it differs from the default.
  const shown = CRM_ACTION_IDS.filter((id) => isFeatureEnabled(CRM_ACTIONS[id].feature, useCases));
  const isOn = (id: CrmActionId) => actions?.[id]?.enabled !== false;
  const patchAction = (id: CrmActionId, patch: { enabled?: boolean; tag_ids?: string[] }) =>
    setActions((cur) => {
      const merged = { ...(cur?.[id] ?? {}), ...patch };
      if (merged.enabled !== false) delete merged.enabled;
      if (!merged.tag_ids || merged.tag_ids.length === 0) delete merged.tag_ids;
      const next = { ...(cur ?? {}) } as AgentActions;
      if (Object.keys(merged).length === 0) delete next[id];
      else next[id] = merged;
      return Object.keys(next).length === 0 ? null : next;
    });
  const chosenTags = actions?.tag_contact?.tag_ids ?? [];

  const save = async () => {
    setSaving(true);
    // Unchanged if the list never loaded: saving must not wipe what the agent had.
    const tool_integrations = selected && enabled ? [...selected] : (agent.tool_integrations ?? null);
    try {
      const res = await fetch(`/api/ai/agents/${agent.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tool_integrations, actions }),
      });
      if (!res.ok) throw new Error();
      toast.success(t('saved'));
      onSaved({ ...agent, tool_integrations, actions });
    } catch {
      toast.error(t('saveFailed'));
    } finally {
      setSaving(false);
    }
  };

  // Ad accounts, contact sync and the like give the AI nothing to call, so they are not offered.
  const withTools = (items ?? []).filter((i) => i.tools.length > 0);
  const allOpen = withTools.length > 0 && withTools.every((i) => open.has(i.id));
  const flip = (set: Set<string>, id: string, on: boolean) => {
    const next = new Set(set);
    if (on) next.add(id);
    else next.delete(id);
    return next;
  };

  const integrations = (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t('title')}</CardTitle>
        <CardDescription>{t('description')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {!items ? (
          <Loader2 className="text-primary size-5 animate-spin" />
        ) : !enabled ? (
          <p className="text-muted-foreground text-sm">{t('notInPlan')}</p>
        ) : withTools.length === 0 ? (
          <p className="text-muted-foreground text-sm">
            {t('none')}{' '}
            <Link href="/integrations" className="text-primary underline-offset-4 hover:underline">
              {t('connect')}
            </Link>
          </p>
        ) : (
          <>
            <div className="flex items-center justify-between gap-2">
              <span className="text-muted-foreground text-xs">
                {t('selectedCount', { count: withTools.filter((i) => selected?.has(i.id)).length })}
              </span>
              <Button variant="ghost" size="sm" onClick={() => setOpen(new Set(allOpen ? [] : withTools.map((i) => i.id)))}>
                {allOpen ? t('hideAll') : t('showAll')}
              </Button>
            </div>
            <ul className="divide-y divide-border rounded-md border border-border">
              {withTools.map((i) => {
                const on = i.tools.filter((x) => x.enabled);
                const expanded = open.has(i.id);
                return (
                  <li key={i.id}>
                    <div className="flex items-center gap-3 px-3">
                      <Checkbox
                        checked={selected?.has(i.id) ?? false}
                        disabled={!canEdit}
                        onCheckedChange={(v) => setSelected((s) => flip(s ?? new Set(), i.id, v === true))}
                        aria-label={i.name}
                      />
                      <button
                        type="button"
                        onClick={() => setOpen((s) => flip(s, i.id, !expanded))}
                        aria-expanded={expanded}
                        className="flex min-w-0 flex-1 items-center gap-2 py-3 text-left text-sm"
                      >
                        <span className="min-w-0 truncate font-medium text-foreground">{i.name}</span>
                        <span className="ml-auto shrink-0 text-xs text-muted-foreground">
                          {t('toolCount', { count: on.length })}
                          {i.status !== 'connected' ? ` · ${t('paused')}` : ''}
                        </span>
                        <ChevronDown className={cn('size-4 shrink-0 text-muted-foreground transition-transform', expanded && 'rotate-180')} />
                      </button>
                    </div>
                    {expanded && (
                      <ul className="space-y-1 pb-3 pl-10 pr-3">
                        {on.length === 0 && <li className="text-xs text-muted-foreground">{t('noneOn')}</li>}
                        {on.map((x) => (
                          <li key={x.id} className="flex items-center justify-between gap-3 text-xs">
                            <span className="min-w-0 truncate text-foreground">{x.title || x.name}</span>
                            <span className="shrink-0 text-muted-foreground">
                              {x.kind === 'read' ? t('reads') : x.auto_approve ? t('automatic') : t('asksFirst')}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </li>
                );
              })}
            </ul>
            <Link href="/integrations" className="inline-block text-xs text-primary underline-offset-4 hover:underline">
              {t('manage')}
            </Link>
            <p className="text-muted-foreground text-xs">{t('safetyHint')}</p>
          </>
        )}
      </CardContent>
    </Card>
  );

  return (
    <div className="space-y-4">
      {shown.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t('actionsTitle')}</CardTitle>
            <CardDescription>{t('actionsDescription')}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {shown.map((id) => (
              <div key={id} className="space-y-2 rounded-md border border-border p-3">
                <div className="flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-foreground">{t(`action.${id}`)}</p>
                    {CRM_ACTIONS[id].approval === 'ask' && <p className="text-xs text-muted-foreground">{t('asksTeammate')}</p>}
                  </div>
                  <Switch checked={isOn(id)} onCheckedChange={(v) => patchAction(id, { enabled: v })} disabled={!canEdit} />
                </div>
                {id === 'tag_contact' && isOn(id) && tags.length > 0 && (
                  <div className="space-y-1.5">
                    <p className="text-xs text-muted-foreground">{chosenTags.length === 0 ? t('anyTag') : t('onlyTags')}</p>
                    <div className="flex flex-wrap gap-1.5">
                      {tags.map((tag) => {
                        const on = chosenTags.includes(tag.id);
                        return (
                          <button
                            key={tag.id}
                            type="button"
                            disabled={!canEdit}
                            onClick={() => patchAction('tag_contact', { tag_ids: on ? chosenTags.filter((x) => x !== tag.id) : [...chosenTags, tag.id] })}
                            className={cn(
                              'rounded-full border px-2.5 py-0.5 text-xs transition-colors disabled:opacity-50',
                              on ? 'border-primary bg-primary/10 text-foreground' : 'border-border text-muted-foreground hover:bg-muted',
                            )}
                          >
                            {tag.name}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            ))}
          </CardContent>
        </Card>
      )}
      {integrations}
      {canEdit ? (
        <div className="flex justify-end">
          <Button onClick={() => void save()} disabled={saving}>
            {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {t('save')}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
