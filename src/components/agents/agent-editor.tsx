'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';
import { AgentTools } from './agent-tools';
import { Blocks, BookOpen, Loader2, Plus, Search, Settings2, Sparkles, Star, Trash2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import { Checkbox } from '@/components/ui/checkbox';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { AiPlayground } from './ai-playground';
import { AgentChecks } from './agent-checks';
import { AddSourceDialog } from './add-source-dialog';
import { SOURCE_ICON, StatusPill } from './knowledge-library';
import { memberLabel } from '@/lib/account/members';
import { AgentHistory } from './agent-history';
import { AgentSaveCheck, type TrialCase } from './agent-save-check';
import type { AccountMember } from '@/types';
import type { AgentDto } from '@/lib/ai/agents-client';
import type { AgentChannel, AgentKind, AgentRouting, KnowledgeMode, RouterSettings } from '@/lib/ai/agents';
import type { AgentDraft } from '@/lib/ai/agent-draft';
import { AiDraftBox } from '@/components/templates/ai-draft-box';
import { makeDefaultAgent, requestAgentDraft } from './agent-actions';
import { RoutingRules } from './routing-rules';
import { useAuth } from '@/hooks/use-auth';
import { createClient } from '@/lib/supabase/client';
import { isFeatureEnabled } from '@/lib/features/use-cases';
import type { Tag } from '@/types';
import type { SourceDto } from '@/lib/ai/knowledge-client';
import type { AgentTemplate } from '@/lib/ai/agent-templates';
import { HeaderBack } from '@/components/layout/header-back';

// Base UI Select can't use an empty value, so "shared queue" gets a sentinel.
const CHANNELS: AgentChannel[] = ['whatsapp', 'web_chat', 'email'];

type SubTab = 'setup' | 'knowledge' | 'tools' | 'playground';

interface Form {
  kind: AgentKind;
  router: RouterSettings;
  name: string;
  description: string;
  is_active: boolean;
  model: string;
  system_prompt: string;
  auto_reply_enabled: boolean;
  reply_mode: 'fallback' | 'always';
  /** null = unlimited. */
  auto_reply_max_per_conversation: number | null;
  /** Tokens per month; null = no limit. */
  monthly_token_cap: number | null;
  /** Hours of silence before one nudge; null = off. */
  followup_after_hours: number | null;
  followup_tag_id: string | null;
  handoff_member_ids: string[];
  channels: AgentChannel[];
  routing: AgentRouting;
  persona_gender: string;
  persona_tone: string;
  persona_behaviour: string;
  persona_avoid: string;
  persona_never: string;
}

interface PersonaDefaults {
  name: string | null;
  gender: string | null;
  tone: string | null;
  behaviour: string | null;
  avoid: string | null;
  never: string | null;
}

/** A template pre-fills a NEW agent; its name/description are already translated. */
export type AgentPreset = Omit<AgentTemplate, 'id'> & { name: string; description: string; kind?: AgentKind; routing?: AgentRouting } & Partial<
    Pick<Form, 'persona_tone' | 'persona_behaviour' | 'persona_avoid' | 'persona_never'>
  >;

function toForm(a: AgentDto | null, preset?: AgentPreset | null): Form {
  return {
    kind: a?.kind ?? preset?.kind ?? 'agent',
    router: a?.router ?? {},
    name: a?.name ?? preset?.name ?? '',
    description: a?.description ?? preset?.description ?? '',
    is_active: a?.is_active ?? true,
    model: a?.model ?? '',
    system_prompt: a?.system_prompt ?? preset?.system_prompt ?? '',
    auto_reply_enabled: a?.is_active ?? true,
    reply_mode: a?.reply_mode === 'always' ? 'always' : 'fallback',
    monthly_token_cap: a?.monthly_token_cap ?? null,
    followup_after_hours: a?.followup_after_hours ?? null,
    followup_tag_id: a?.followup_tag_id ?? null,
    auto_reply_max_per_conversation: a ? a.auto_reply_max_per_conversation : (preset?.auto_reply_max_per_conversation ?? null),
    handoff_member_ids: a?.handoff_member_ids ?? (a?.handoff_agent_id ? [a.handoff_agent_id] : []),
    channels: a?.channels ?? preset?.channels ?? ['whatsapp', 'web_chat', 'email'],
    routing: a?.routing ?? preset?.routing ?? {},
    persona_gender: a?.persona_gender ?? '',
    persona_tone: a?.persona_tone ?? preset?.persona_tone ?? '',
    persona_behaviour: a?.persona_behaviour ?? preset?.persona_behaviour ?? '',
    persona_avoid: a?.persona_avoid ?? preset?.persona_avoid ?? '',
    persona_never: a?.persona_never ?? preset?.persona_never ?? '',
  };
}

export function AgentEditor({
  agent,
  agents,
  onMadeDefault,
  members,
  canEdit,
  workspaceModel,
  usesPlatform = false,
  initialTab = 'setup',
  preset,
  onBack,
  onSaved,
  onDeleted,
}: {
  /** null = creating a new agent. */
  agent: AgentDto | null;
  /** The workspace's agents, for a router to choose from. */
  agents: AgentDto[];
  onMadeDefault: (id: string) => void;
  members: AccountMember[];
  canEdit: boolean;
  /** The workspace model, shown as the default. */
  workspaceModel: string | null;
  /** The workspace uses OgaDesk's own AI, so there is no model to choose. */
  usesPlatform?: boolean;
  initialTab?: SubTab;
  /** Template to start a new agent from. */
  preset?: AgentPreset | null;
  onBack: () => void;
  onSaved: (agent: AgentDto) => void;
  onDeleted: (id: string) => void;
}) {
  const { channels: visibleChannels } = useAuth();
  const t = useTranslations('Agents.editor');
  const [tab, setTab] = useState<SubTab>(agent ? initialTab : 'setup');
  const [form, setForm] = useState<Form>(() => toForm(agent, agent ? null : preset));
  const [saving, setSaving] = useState(false);
  const [checksVersion, setChecksVersion] = useState(0);
  const { useCases } = useAuth();
  const canFollowUp = isFeatureEnabled('action.aiFollowups', useCases);
  const [tags, setTags] = useState<Tag[]>([]);
  useEffect(() => {
    if (!canFollowUp) return;
    let alive = true;
    void createClient()
      .from('tags')
      .select('*')
      .order('name')
      .then(({ data }) => alive && setTags((data ?? []) as Tag[]));
    return () => {
      alive = false;
    };
  }, [canFollowUp]);
  // The platform's default persona: shown as the placeholders of the optional persona fields (empty = use it).
  const [defaults, setDefaults] = useState<PersonaDefaults | null>(null);
  useEffect(() => {
    let live = true;
    fetch('/api/ai/persona-defaults')
      .then((r) => (r.ok ? r.json() : null))
      .then((d: PersonaDefaults | null) => live && setDefaults(d))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);
  const [deleting, setDeleting] = useState(false);
  const [defaulting, setDefaulting] = useState(false);
  // Bumped when the AI rewrites the form, so fields that keep their own text start over.
  const [drafted, setDrafted] = useState(0);
  const tl = useTranslations('Agents.list');
  const router = form.kind === 'router';
  const choices = agents.filter((a) => a.kind !== 'router');

  const makeDefault = async () => {
    if (!agent) return;
    setDefaulting(true);
    try {
      const error = await makeDefaultAgent(agent.id);
      if (error !== null) return void toast.error(error || tl('makeDefaultFailed'));
      toast.success(tl('madeDefault', { name: agent.name }));
      onMadeDefault(agent.id);
    } finally {
      setDefaulting(false);
    }
  };

  const draft = async (instruction: string) => {
    const current = form.system_prompt.trim()
      ? {
          name: form.name,
          description: form.description,
          system_prompt: form.system_prompt,
          persona_tone: form.persona_tone,
          persona_behaviour: form.persona_behaviour,
          persona_avoid: form.persona_avoid,
          persona_never: form.persona_never,
        }
      : null;
    const out = await requestAgentDraft(instruction, current, form.kind);
    if (!out.ok) return out;
    const d: AgentDraft = out.draft;
    setForm((f) => ({
      ...f,
      // An edit keeps what the answer left empty; the name is only replaced when there was none or it changed.
      name: d.name || f.name,
      description: d.description || f.description,
      system_prompt: d.system_prompt,
      persona_tone: d.persona_tone || f.persona_tone,
      persona_behaviour: d.persona_behaviour || f.persona_behaviour,
      persona_avoid: d.persona_avoid || f.persona_avoid,
      persona_never: d.persona_never || f.persona_never,
      routing: d.keywords.length > 0 ? { ...f.routing, keywords: d.keywords } : f.routing,
    }));
    setDrafted((n) => n + 1);
    setTab('setup');
    return { ok: true as const };
  };

  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => ({ ...f, [k]: v }));
  const disabled = !canEdit || saving;

  // Saving a change that could alter answers: offer to try it on the saved Checks first (skippable).
  const [trial, setTrial] = useState<TrialCase[] | null>(null);
  const answerFields = ['system_prompt', 'persona_gender', 'persona_tone', 'persona_behaviour', 'persona_avoid', 'persona_never'] as const;
  const changesAnswers = () =>
    !!agent &&
    (answerFields.some((k) => (form[k] || '') !== (agent[k] ?? '')) || (!usesPlatform && (form.model.trim() || '') !== (agent.model ?? '')));

  const trySave = async () => {
    if (!form.name.trim()) return void toast.error(t('nameRequired'));
    if (agent && canEdit && changesAnswers()) {
      const res = await fetch(`/api/ai/evals?agent_id=${agent.id}`, { cache: 'no-store' }).catch(() => null);
      const data = res?.ok ? await res.json().catch(() => ({})) : {};
      const cases = (data.cases ?? []) as TrialCase[];
      if (cases.length > 0) return void setTrial(cases.map((c) => ({ id: c.id, question: c.question })));
    }
    await save();
  };

  const save = async () => {
    if (!form.name.trim()) return void toast.error(t('nameRequired'));
    setTrial(null);
    setSaving(true);
    try {
      const res = await fetch(agent ? `/api/ai/agents/${agent.id}` : '/api/ai/agents', {
        method: agent ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...form,
          model: form.model.trim() || null,
          router: router ? form.router : undefined,
          handoff_agent_id: undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return void toast.error(data.error ?? t('saveFailed'));
      toast.success(agent ? t('saved') : t('created'));
      onSaved({ ...(agent ?? {}), ...data.agent, source_count: agent?.source_count ?? 0 } as AgentDto);
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!agent || !window.confirm(t('confirmDelete', { name: agent.name }))) return;
    setDeleting(true);
    try {
      const res = await fetch(`/api/ai/agents/${agent.id}`, { method: 'DELETE' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return void toast.error(data.error ?? t('deleteFailed'));
      toast.success(t('deleted'));
      onDeleted(agent.id);
    } finally {
      setDeleting(false);
    }
  };

  const toggleChannel = (c: AgentChannel, on: boolean) =>
    set('channels', on ? CHANNELS.filter((x) => x === c || form.channels.includes(x)) : form.channels.filter((x) => x !== c));

  return (
    <div className="space-y-4">
      <HeaderBack onClick={onBack} label={t('allAgents')} />

      <h2 className="flex items-center gap-2 text-lg font-semibold text-foreground">
        {agent ? agent.name : router ? t('newRouter') : t('newAgent')}
        {router && <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">{tl('router')}</span>}
        {agent?.is_default && (
          <span
            className="rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary"
            title={t('defaultHint')}
          >
            {t('default')}
          </span>
        )}
      </h2>

      <Tabs value={tab} onValueChange={(v) => setTab(v as SubTab)}>
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <TabsList>
          <TabsTrigger value="setup">
            <Settings2 className="mr-1.5 h-4 w-4" /> {t('tabSetup')}
          </TabsTrigger>
          {!router && (
            <>
              <TabsTrigger value="knowledge" disabled={!agent}>
                <BookOpen className="mr-1.5 h-4 w-4" /> {t('tabKnowledge')}
              </TabsTrigger>
              <TabsTrigger value="tools" disabled={!agent}>
                <Blocks className="mr-1.5 h-4 w-4" /> {t('tabTools')}
              </TabsTrigger>
            </>
          )}
          <TabsTrigger value="playground" disabled={!agent}>
            <Sparkles className="mr-1.5 h-4 w-4" /> {t('tabPlayground')}
          </TabsTrigger>
        </TabsList>
          <div className="ml-auto flex flex-wrap items-center justify-end gap-1">
            {canEdit && isFeatureEnabled('action.aiAgentDraft', useCases) && (
              <AiDraftBox
                hasContent={!!form.system_prompt.trim()}
                disabled={saving}
                placeholder={form.system_prompt.trim() ? t('aiEditPlaceholder') : t('aiDraftPlaceholder')}
                className="w-full sm:w-96"
                run={draft}
              />
            )}
            {agent && canEdit && !agent.is_default && agent.is_active && (
              <Button variant="ghost" size="sm" onClick={makeDefault} disabled={defaulting}>
                {defaulting ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Star className="mr-1.5 h-4 w-4" />}
                {tl('makeDefault')}
              </Button>
            )}
            {agent && canEdit && (
              <AgentHistory
                agent={agent}
                members={members}
                onRestored={(restored) => {
                  setForm(toForm(restored));
                  setDrafted((n) => n + 1);
                  onSaved(restored);
                }}
              />
            )}
            {agent && !agent.is_default && canEdit && (
              <Button variant="ghost" size="sm" onClick={remove} disabled={deleting} className="text-destructive hover:text-destructive">
                {deleting ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Trash2 className="mr-1.5 h-4 w-4" />}
                {t('delete')}
              </Button>
            )}
          </div>
        </div>

        <TabsContent value="setup" className="mt-4 space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">{t('identity')}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className={usesPlatform ? 'space-y-1.5' : 'grid gap-4 sm:grid-cols-2'}>
                <div className="space-y-1.5">
                  <Label htmlFor="ag-name">{t('name')}</Label>
                  <Input id="ag-name" value={form.name} onChange={(e) => set('name', e.target.value)} placeholder={defaults?.name || t('namePlaceholder')} maxLength={80} disabled={disabled} />
                </div>
                {!usesPlatform && (
                  <div className="space-y-1.5">
                    <Label htmlFor="ag-model">
                      {t('model')} <span className="font-normal text-muted-foreground">{t('optional')}</span>
                    </Label>
                    <Input
                      id="ag-model"
                      value={form.model}
                      onChange={(e) => set('model', e.target.value)}
                      placeholder={workspaceModel ? t('modelDefault', { model: workspaceModel }) : ''}
                      disabled={disabled}
                    />
                  </div>
                )}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="ag-desc">
                  {t('description')} <span className="font-normal text-muted-foreground">{t('optional')}</span>
                </Label>
                <Input id="ag-desc" value={form.description} onChange={(e) => set('description', e.target.value)} placeholder={t('descriptionPlaceholder')} disabled={disabled} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="ag-prompt">{router ? t('routerRules') : t('instructions')}</Label>
                <Textarea
                  id="ag-prompt"
                  value={form.system_prompt}
                  onChange={(e) => set('system_prompt', e.target.value)}
                  placeholder={router ? t('routerRulesPlaceholder') : t('instructionsPlaceholder')}
                  rows={7}
                  disabled={disabled}
                />
              </div>
              <div className="flex items-center justify-between gap-4 rounded-md border border-border p-3">
                <div>
                  <p className="text-sm font-medium text-foreground">{t('active')}</p>
                </div>
                <Switch
                  checked={form.is_active}
                  onCheckedChange={(v) => setForm((f) => ({ ...f, is_active: v, auto_reply_enabled: v }))}
                  disabled={disabled}
                />
              </div>
            </CardContent>
          </Card>

          {form.is_active && (
          <>
          {!router && (
          <Card>
            <CardHeader>
              <CardTitle className="text-base">{t('personaTitle')}</CardTitle>
              <p className="text-sm text-muted-foreground">{t('personaDesc')}</p>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="ag-gender">{t('personaGender')}</Label>
                  <Input id="ag-gender" value={form.persona_gender} onChange={(e) => set('persona_gender', e.target.value)} placeholder={defaults?.gender || t('personaGenderPlaceholder')} maxLength={60} disabled={disabled} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="ag-tone">{t('personaTone')}</Label>
                  <Input id="ag-tone" value={form.persona_tone} onChange={(e) => set('persona_tone', e.target.value)} placeholder={defaults?.tone || t('personaTonePlaceholder')} maxLength={400} disabled={disabled} />
                </div>
              </div>
              {([
                ['persona_behaviour', 'personaBehaviour', defaults?.behaviour, 'personaBehaviourPlaceholder'],
                ['persona_avoid', 'personaAvoid', defaults?.avoid, 'personaAvoidPlaceholder'],
                ['persona_never', 'personaNever', defaults?.never, 'personaNeverPlaceholder'],
              ] as const).map(([field, label, dflt, fallback]) => (
                <div key={field} className="space-y-1.5">
                  <Label htmlFor={`ag-${field}`}>{t(label)}</Label>
                  <Textarea id={`ag-${field}`} value={form[field]} onChange={(e) => set(field, e.target.value)} placeholder={dflt || t(fallback)} rows={3} maxLength={1500} disabled={disabled} />
                </div>
              ))}
              <p className="text-xs text-muted-foreground">{t('personaInheritHint')}</p>
            </CardContent>
          </Card>
          )}

          <Card>
            <CardHeader>
              <CardTitle className="text-base">{t('routing')}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex flex-wrap gap-4">
                {CHANNELS.filter((c) => !visibleChannels || visibleChannels.includes(c)).map((c) => (
                  <label key={c} className="flex items-center gap-2 text-sm text-foreground">
                    <Checkbox checked={form.channels.includes(c)} onCheckedChange={(v) => toggleChannel(c, v === true)} disabled={disabled} />
                    {t(`channel.${c}`)}
                  </label>
                ))}
              </div>
              {router ? (
                <RouterChoices value={form.router} onChange={(r) => set('router', r)} choices={choices} isDefault={!!agent?.is_default} disabled={disabled} />
              ) : (
                <div className="space-y-2 border-t border-border pt-4">
                  <p className="text-sm font-medium text-foreground">{t('useWhen')}</p>
                  <RoutingRules key={drafted} value={form.routing} onChange={(r) => set('routing', r)} disabled={disabled} />
                </div>
              )}
            </CardContent>
          </Card>

          {!router && (
          <Card>
            <CardHeader>
              <CardTitle className="text-base">{t('repliesTitle')}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex items-center justify-between gap-4">
                <Label htmlFor="ag-when">{t('replyWhen')}</Label>
                <Select
                  value={form.reply_mode}
                  onValueChange={(v) => v && set('reply_mode', v as 'fallback' | 'always')}
                  disabled={disabled}
                >
                  <SelectTrigger id="ag-when" className="min-w-56">
                    <SelectValue>{t(`replyWhenOption.${form.reply_mode}`)}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="fallback">{t('replyWhenOption.fallback')}</SelectItem>
                    <SelectItem value="always">{t('replyWhenOption.always')}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="flex items-center justify-between gap-4">
                <div>
                  <Label htmlFor="ag-max">{t('maxReplies')}</Label>
                </div>
                <Input
                  id="ag-max"
                  type="number"
                  min={1}
                  max={100}
                  value={form.auto_reply_max_per_conversation ?? ''}
                  placeholder={t('maxRepliesUnlimited')}
                  onChange={(e) => {
                    const n = Math.floor(Number(e.target.value));
                    set('auto_reply_max_per_conversation', e.target.value === '' || !Number.isFinite(n) || n < 1 ? null : Math.min(100, n));
                  }}
                  className="w-28"
                  disabled={disabled}
                />
              </div>
              {canFollowUp && (
                <div className="space-y-3 rounded-md border border-border p-3">
                  <div className="flex items-center justify-between gap-4">
                    <div className="min-w-0">
                      <Label htmlFor="ag-followup">{t('followup')}</Label>
                      <p className="text-xs text-muted-foreground">{t('followupHint')}</p>
                    </div>
                    <Select
                      value={String(form.followup_after_hours ?? 0)}
                      onValueChange={(v) => set('followup_after_hours', v && Number(v) > 0 ? Number(v) : null)}
                      disabled={disabled}
                    >
                      <SelectTrigger id="ag-followup" className="min-w-36">
                        <SelectValue>{form.followup_after_hours ? t('followupAfter', { hours: form.followup_after_hours }) : t('followupOff')}</SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="0">{t('followupOff')}</SelectItem>
                        {[2, 6, 20].map((h) => (
                          <SelectItem key={h} value={String(h)}>
                            {t('followupAfter', { hours: h })}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  {form.followup_after_hours && tags.length > 0 && (
                    <div className="flex items-center justify-between gap-4">
                      <Label htmlFor="ag-followup-tag">{t('followupTag')}</Label>
                      <Select
                        value={form.followup_tag_id ?? 'any'}
                        onValueChange={(v) => set('followup_tag_id', v && v !== 'any' ? v : null)}
                        disabled={disabled}
                      >
                        <SelectTrigger id="ag-followup-tag" className="min-w-36">
                          <SelectValue>{tags.find((x) => x.id === form.followup_tag_id)?.name ?? t('followupAnyChat')}</SelectValue>
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="any">{t('followupAnyChat')}</SelectItem>
                          {tags.map((tag) => (
                            <SelectItem key={tag.id} value={tag.id}>
                              {tag.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  )}
                </div>
              )}
              <div className="flex items-center justify-between gap-4">
                <Label htmlFor="ag-cap">{t('monthlyCap')}</Label>
                <Input
                  id="ag-cap"
                  type="number"
                  min={1000}
                  step={1000}
                  value={form.monthly_token_cap ?? ''}
                  placeholder={t('monthlyCapNone')}
                  onChange={(e) => {
                    const n = Math.floor(Number(e.target.value));
                    set('monthly_token_cap', e.target.value === '' || !Number.isFinite(n) || n < 1 ? null : n);
                  }}
                  className="w-36"
                  disabled={disabled}
                />
              </div>
              <div className="space-y-1.5">
                <Label>{t('handoffTo')}</Label>
                {members.length === 0 ? (
                  <p className="text-xs text-muted-foreground">{t('handoffQueue')}</p>
                ) : (
                  <ul className="max-h-48 divide-y divide-border overflow-y-auto rounded-lg border border-border">
                    {members.map((m) => (
                      <li key={m.user_id}>
                        <label className="flex cursor-pointer items-center gap-3 px-3 py-2 text-sm hover:bg-muted/30">
                          <Checkbox
                            checked={form.handoff_member_ids.includes(m.user_id)}
                            onCheckedChange={(v) =>
                              set(
                                'handoff_member_ids',
                                v === true
                                  ? [...form.handoff_member_ids, m.user_id]
                                  : form.handoff_member_ids.filter((id) => id !== m.user_id),
                              )
                            }
                            disabled={disabled}
                          />
                          <span className="truncate text-foreground">{memberLabel(m)}</span>
                        </label>
                      </li>
                    ))}
                  </ul>
                )}
                <p className="text-xs text-muted-foreground">
                  {form.handoff_member_ids.length === 0 ? t('handoffQueue') : t('handoffRotation', { count: form.handoff_member_ids.length })}
                </p>
              </div>
            </CardContent>
          </Card>
          )}
          </>
          )}

          {canEdit && (
            <div className="flex justify-end">
              <Button onClick={() => void trySave()} disabled={saving}>
                {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                {agent ? t('save') : t('create')}
              </Button>
            </div>
          )}
        </TabsContent>

        {agent && !router && (
          <TabsContent value="knowledge" className="mt-4">
            <AgentKnowledge agent={agent} canEdit={canEdit} onSaved={onSaved} />
          </TabsContent>
        )}

        {agent && !router && (
          <TabsContent value="tools" className="mt-4">
            <AgentTools agent={agent} canEdit={canEdit} onSaved={onSaved} />
          </TabsContent>
        )}

        {agent && (
          <TabsContent value="playground" className="mt-4">
            <AiPlayground agentId={agent.id} onCheckSaved={canEdit && !router ? () => setChecksVersion((v) => v + 1) : undefined} />
            {!router && <AgentChecks agentId={agent.id} canEdit={canEdit} refreshKey={checksVersion} />}
          </TabsContent>
        )}
      </Tabs>
      {trial && agent && (
        <AgentSaveCheck
          cases={trial}
          draft={{ ...form, model: form.model.trim() || null }}
          onSave={() => void save()}
          onCancel={() => setTrial(null)}
        />
      )}
    </div>
  );
}

/** Which agents a router may pick from, and which one to use when it can't tell. */
function RouterChoices({
  value,
  onChange,
  choices,
  isDefault,
  disabled,
}: {
  value: RouterSettings;
  onChange: (next: RouterSettings) => void;
  choices: AgentDto[];
  isDefault: boolean;
  disabled: boolean;
}) {
  const t = useTranslations('Agents.editor');
  const picked = value.agent_ids ?? [];
  const fallback = choices.find((a) => a.id === value.fallback_agent_id);
  return (
    <div className="space-y-4 border-t border-border pt-4">
      {!isDefault && <p className="rounded-md border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-xs text-foreground">{t('routerNotDefault')}</p>}
      <div className="space-y-1.5">
        <p className="text-sm font-medium text-foreground">{t('routerChoices')}</p>
        <div className="flex flex-wrap gap-4">
          {choices.map((a) => (
            <label key={a.id} className="flex items-center gap-2 text-sm text-foreground">
              <Checkbox
                checked={picked.includes(a.id)}
                onCheckedChange={(v) => onChange({ ...value, agent_ids: v === true ? [...picked, a.id] : picked.filter((id) => id !== a.id) })}
                disabled={disabled}
              />
              {a.name}
            </label>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">{t('routerChoicesHint')}</p>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <Label htmlFor="ag-fallback">{t('routerFallback')}</Label>
        <Select
          value={value.fallback_agent_id ?? 'auto'}
          onValueChange={(v) => onChange({ ...value, fallback_agent_id: v && v !== 'auto' ? v : null })}
          disabled={disabled}
        >
          <SelectTrigger id="ag-fallback" className="min-w-56">
            <SelectValue>{fallback?.name ?? t('routerFallbackAuto')}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="auto">{t('routerFallbackAuto')}</SelectItem>
            {choices.map((a) => (
              <SelectItem key={a.id} value={a.id}>
                {a.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </div>
  );
}

/** Which library sources the agent may search. */
function AgentKnowledge({
  agent,
  canEdit,
  onSaved,
}: {
  agent: AgentDto;
  canEdit: boolean;
  onSaved: (agent: AgentDto) => void;
}) {
  const t = useTranslations('Agents.editor');
  const [mode, setMode] = useState<KnowledgeMode>(agent.knowledge_mode);
  const [sources, setSources] = useState<SourceDto[] | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [initial, setInitial] = useState<{ mode: KnowledgeMode; ids: string }>({ mode: agent.knowledge_mode, ids: '' });
  const [query, setQuery] = useState('');
  const [saving, setSaving] = useState(false);
  const [adding, setAdding] = useState(false);

  const load = useCallback(async () => {
    const [srcRes, agentRes] = await Promise.all([
      fetch('/api/ai/knowledge/sources', { cache: 'no-store' }),
      fetch(`/api/ai/agents/${agent.id}`, { cache: 'no-store' }),
    ]);
    const srcData = await srcRes.json().catch(() => ({}));
    const agentData = await agentRes.json().catch(() => ({}));
    setSources(srcData.sources ?? []);
    const ids: string[] = agentData.agent?.source_ids ?? [];
    setSelected(new Set(ids));
    setInitial({ mode: agentData.agent?.knowledge_mode ?? agent.knowledge_mode, ids: [...ids].sort().join(',') });
    setMode(agentData.agent?.knowledge_mode ?? agent.knowledge_mode);
  }, [agent.id, agent.knowledge_mode]);

  useEffect(() => {
    void load();
  }, [load]);

  const dirty = mode !== initial.mode || [...selected].sort().join(',') !== initial.ids;
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (sources ?? []).filter((s) => !q || s.name.toLowerCase().includes(q));
  }, [sources, query]);

  const toggle = (id: string, on: boolean) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  const save = async () => {
    setSaving(true);
    try {
      const [modeRes, linkRes] = await Promise.all([
        mode !== initial.mode
          ? fetch(`/api/ai/agents/${agent.id}`, {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ knowledge_mode: mode }),
            })
          : Promise.resolve(null),
        fetch(`/api/ai/agents/${agent.id}/knowledge`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ source_ids: [...selected] }),
        }),
      ]);
      const bad = [modeRes, linkRes].find((r) => r && !r.ok);
      if (bad) {
        const data = await bad.json().catch(() => ({}));
        return void toast.error(data.error ?? t('saveFailed'));
      }
      toast.success(t('knowledgeSaved'));
      setInitial({ mode, ids: [...selected].sort().join(',') });
      onSaved({ ...agent, knowledge_mode: mode, source_count: selected.size });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t('knowledgeTitle')}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-2 sm:grid-cols-2">
          {(['all', 'selected'] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => canEdit && setMode(m)}
              disabled={!canEdit}
              className={cn(
                'rounded-lg border p-3 text-left transition-colors',
                mode === m ? 'border-primary bg-primary/5' : 'border-border hover:bg-muted/40',
              )}
            >
              <p className="text-sm font-medium text-foreground">{t(`mode.${m}`)}</p>
              <p className="text-xs text-muted-foreground">{t(`modeDesc.${m}`)}</p>
            </button>
          ))}
        </div>

        {mode === 'selected' && (
          <div className="space-y-2">
            <div className="flex gap-2">
              <div className="relative flex-1">
                <Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('searchSources')} className="pl-8" />
              </div>
              {canEdit && (
                <Button variant="outline" size="sm" onClick={() => setAdding(true)}>
                  <Plus className="mr-1.5 h-4 w-4" /> {t('addSource')}
                </Button>
              )}
            </div>
            {sources === null ? (
              <div className="flex justify-center py-6 text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" />
              </div>
            ) : sources.length === 0 ? (
              <p className="rounded-lg border border-dashed border-border px-3 py-6 text-center text-sm text-muted-foreground">
                {t('libraryEmpty')}
              </p>
            ) : (
              <ul className="max-h-[420px] divide-y divide-border overflow-y-auto rounded-lg border border-border">
                {visible.map((s) => {
                  const Icon = SOURCE_ICON[s.type];
                  return (
                    <li key={s.id}>
                      <label className="flex cursor-pointer items-center gap-3 px-3 py-2 hover:bg-muted/30">
                        <Checkbox checked={selected.has(s.id)} onCheckedChange={(v) => toggle(s.id, v === true)} disabled={!canEdit} />
                        <Icon className="h-4 w-4 shrink-0 text-muted-foreground" />
                        <span className="min-w-0 flex-1 truncate text-sm text-foreground">{s.name}</span>
                        <StatusPill status={s.status} error={s.error} />
                      </label>
                    </li>
                  );
                })}
              </ul>
            )}
            <p className="text-xs text-muted-foreground">{t('selectedCount', { count: selected.size })}</p>
          </div>
        )}

        {canEdit && (
          <div className="flex justify-end">
            <Button onClick={save} disabled={!dirty || saving}>
              {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {t('save')}
            </Button>
          </div>
        )}
      </CardContent>

      <AddSourceDialog
        open={adding}
        onOpenChange={setAdding}
        linkAgentId={agent.id}
        onCreated={(s) => {
          setSources((list) => [s, ...(list ?? [])]);
          // The server linked it; reflect that without a refetch.
          setSelected((prev) => new Set(prev).add(s.id));
          setInitial((i) => ({ ...i, ids: [...new Set([...i.ids.split(',').filter(Boolean), s.id])].sort().join(',') }));
        }}
      />
    </Card>
  );
}
