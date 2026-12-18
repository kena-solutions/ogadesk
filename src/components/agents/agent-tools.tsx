'use client';

// Which integrations (Settings → Integrations) this agent's AI may use. All connected ones by default.

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { Loader2 } from 'lucide-react';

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
import { SegmentedControl } from '@/components/ui/segmented-control';
import type { AgentDto } from '@/lib/ai/agents-client';

interface IntegrationLite {
  id: string;
  name: string;
  kind: string;
  status: string;
  tools: { enabled: boolean }[];
}

export function AgentTools({ agent, canEdit, onSaved }: { agent: AgentDto; canEdit: boolean; onSaved: (a: AgentDto) => void }) {
  const t = useTranslations('Agents.tools');
  const { useCases } = useAuth();
  const [actions, setActions] = useState<AgentActions | null>(agent.actions ?? null);
  const [tags, setTags] = useState<Tag[]>([]);
  const [items, setItems] = useState<IntegrationLite[] | null>(null);
  const [enabled, setEnabled] = useState(true);
  const [mode, setMode] = useState<'all' | 'selected'>(agent.tool_integrations ? 'selected' : 'all');
  const [selected, setSelected] = useState<Set<string>>(new Set(agent.tool_integrations ?? []));
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    fetch('/api/integrations', { cache: 'no-store' })
      .then((r) => r.json())
      .then((j: { integrations?: IntegrationLite[]; usage?: { enabled: boolean } }) => {
        setItems(j.integrations ?? []);
        setEnabled(j.usage?.enabled !== false);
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
    const tool_integrations = mode === 'all' ? null : [...selected];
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

  const integrations = (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t('title')}</CardTitle>
        <CardDescription>{t('description')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {!items ? (
          <Loader2 className="text-primary size-5 animate-spin" />
        ) : !enabled ? (
          <p className="text-muted-foreground text-sm">{t('notInPlan')}</p>
        ) : items.length === 0 ? (
          <p className="text-muted-foreground text-sm">
            {t('none')}{' '}
            <Link href="/integrations" className="text-primary underline-offset-4 hover:underline">
              {t('connect')}
            </Link>
          </p>
        ) : (
          <>
            <SegmentedControl
              value={mode}
              onChange={setMode}
              disabled={!canEdit}
              options={[
                { value: 'all', label: t('all') },
                { value: 'selected', label: t('selected') },
              ]}
              className="w-fit"
            />
            {mode === 'selected' ? (
              <ul className="space-y-2">
                {items.map((i) => (
                  <li key={i.id}>
                    <label className="flex items-center gap-2 text-sm">
                      <Checkbox
                        checked={selected.has(i.id)}
                        disabled={!canEdit}
                        onCheckedChange={(v) =>
                          setSelected((s) => {
                            const n = new Set(s);
                            if (v === true) n.add(i.id);
                            else n.delete(i.id);
                            return n;
                          })
                        }
                      />
                      <span>{i.name}</span>
                      <span className="text-muted-foreground text-xs">
                        {t('toolCount', { count: i.tools.filter((x) => x.enabled).length })}
                        {i.status !== 'connected' ? ` · ${t('paused')}` : ''}
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-muted-foreground text-xs">{t('allHint', { count: items.filter((i) => i.status === 'connected').length })}</p>
            )}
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
