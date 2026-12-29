"use client"

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { useTranslations } from "next-intl"
import { toast } from "sonner"
import {
  ArrowLeft,
  ChevronDown,
  Plus,
  Trash2,
  GripVertical,
  MessageSquare,
  FileText,
  Tag,
  TagIcon,
  UserCheck,
  Bot,
  PencilLine,
  Briefcase,
  Hourglass,
  GitBranch,
  Webhook,
  Ban,
  CheckCircle2,
  CircleSlash,
  Zap,
  Loader2,
  ArrowDown,
  ArrowUp,
  MousePointerClick,
  List,
  Mail,
  Smartphone,
  Sparkles,
} from "lucide-react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Switch } from "@/components/ui/switch"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import type {
  AutomationStepType,
  AutomationTriggerType,
  InteractiveMessagePayload,
} from "@/types"
import {
  InteractiveBuilder,
  blankButtonsPayload,
  blankListPayload,
} from "@/components/interactive/interactive-builder"
import { TriggerCard } from "@/components/automations/trigger-card"
import { ResourceSelect } from "@/components/automations/resource-select"
import { useResource } from "@/components/automations/use-automation-resources"
import {
  EmailStepFields,
  FieldBlock,
  SendTemplateFields,
  SmsStepFields,
  WhatsAppFromField,
} from "@/components/automations/step-fields"
import { TagMultiSelect } from "@/components/automations/tag-multi-select"
import { MessageTextField } from "@/components/automations/message-text-field"
import { fillSample } from "@/lib/templates/variable-tags"
import { fillVariables, SAMPLE_CONTACT } from "@/lib/templates/variables"
import { useFeatureGate } from "@/hooks/use-feature-gate"
import { interactivePayloadPreviewText } from "@/lib/whatsapp/interactive"
import { tagIdsOf } from "@/lib/automations/trigger-config"
import {
  childPath,
  insertAt,
  mapAtPath,
  moveAt,
  removeAt,
  type ParentScope,
  type StepPath,
} from "@/lib/automations/builder-tree"
import { cn } from "@/lib/utils"
import { ConditionRulesEditor } from "@/components/conditions/condition-rules"
import { conditionWarnings, replyChoices } from "@/lib/conditions/context"
import { automationCondition } from "@/lib/conditions/legacy"
import { AutomationAiPanel } from "@/components/automations/ai-panel"
import { applyDraft, fingerprint, toDraft } from "@/lib/automations/builder-draft"
import { AUTOMATIONS_CHANGED } from "@/lib/automations/changed-event"

// ------------------------------------------------------------
// Types (builder-local - mirror the flattened rows we POST)
// ------------------------------------------------------------

export interface BuilderStep {
  /** Client id; the API assigns real UUIDs server-side. */
  cid: string
  id?: string
  step_type: AutomationStepType
  step_config: Record<string, unknown>
  branches?: { yes: BuilderStep[]; no: BuilderStep[] }
}

export interface BuilderInitial {
  id?: string
  name: string
  description: string
  trigger_type: AutomationTriggerType
  trigger_config: Record<string, unknown>
  is_active: boolean
  steps: BuilderStep[]
}

// ------------------------------------------------------------
// Step metadata - one source of truth for icon + label + border color
// ------------------------------------------------------------

interface StepMeta {
  label: string
  icon: typeof Zap
  /** Left-border accent color per spec. */
  border: string
}

const STEP_META: Record<AutomationStepType, StepMeta> = {
  send_message: { label: "send_message", icon: MessageSquare, border: "border-l-primary" },
  send_buttons: { label: "send_buttons", icon: MousePointerClick, border: "border-l-primary" },
  send_list: { label: "send_list", icon: List, border: "border-l-primary" },
  send_template: { label: "send_template", icon: FileText, border: "border-l-primary" },
  send_email: { label: "send_email", icon: Mail, border: "border-l-primary" },
  send_sms: { label: "send_sms", icon: Smartphone, border: "border-l-primary" },
  add_tag: { label: "add_tag", icon: Tag, border: "border-l-primary" },
  remove_tag: { label: "remove_tag", icon: TagIcon, border: "border-l-primary" },
  assign_conversation: { label: "assign_conversation", icon: UserCheck, border: "border-l-primary" },
  assign_ai_agent: { label: "assign_ai_agent", icon: Bot, border: "border-l-primary" },
  update_contact_field: { label: "update_contact_field", icon: PencilLine, border: "border-l-primary" },
  create_deal: { label: "create_deal", icon: Briefcase, border: "border-l-primary" },
  wait: { label: "wait", icon: Hourglass, border: "border-l-border" },
  condition: { label: "condition", icon: GitBranch, border: "border-l-amber-500" },
  send_webhook: { label: "send_webhook", icon: Webhook, border: "border-l-primary" },
  close_conversation: { label: "close_conversation", icon: CircleSlash, border: "border-l-primary" },
  block_contact: { label: "block_contact", icon: Ban, border: "border-l-destructive" },
  unblock_contact: { label: "unblock_contact", icon: CheckCircle2, border: "border-l-primary" },
}

const ADDABLE_STEPS: AutomationStepType[] = [
  "send_message",
  "send_buttons",
  "send_list",
  "send_template",
  "send_email",
  "send_sms",
  "add_tag",
  "remove_tag",
  "assign_conversation",
  "assign_ai_agent",
  "update_contact_field",
  "create_deal",
  "wait",
  "condition",
  "send_webhook",
  "close_conversation",
  "block_contact",
  "unblock_contact",
]

/** A message as a sample contact would read it, for the preview. */
const sampleText = (text: string) => fillVariables(fillSample(text), SAMPLE_CONTACT)

function cid(): string {
  return (
    "c_" +
    (typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : Math.random().toString(36).slice(2) + Date.now().toString(36))
  )
}

function newStepId(): string | undefined {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : undefined
}

// The send_buttons / send_list step_config IS an InteractiveMessagePayload,
// but step_config is typed generically as Record<string, unknown>. These two
// helpers hold the single unavoidable structural cast in one place so a
// payload-shape change has one seam to update instead of four scattered
// `as unknown as` sites.
function toStepConfig(p: InteractiveMessagePayload): Record<string, unknown> {
  return p as unknown as Record<string, unknown>
}
function asInteractive(cfg: Record<string, unknown>): InteractiveMessagePayload {
  return cfg as unknown as InteractiveMessagePayload
}

function blankConfig(type: AutomationStepType): Record<string, unknown> {
  switch (type) {
    case "send_message":
      return { text: "" }
    case "send_buttons":
      return toStepConfig(blankButtonsPayload())
    case "send_list":
      return toStepConfig(blankListPayload())
    case "send_template":
      return { template_name: "", language: "en_US" }
    case "send_email":
    case "send_sms":
      return { template_id: "" }
    case "add_tag":
    case "remove_tag":
      return { tag_ids: [] }
    case "assign_conversation":
      return { mode: "round_robin" }
    case "assign_ai_agent":
      return { agent_id: "" }
    case "update_contact_field":
      return { field: "name", value: "" }
    case "create_deal":
      return { pipeline_id: "", stage_id: "", title: "", value: 0 }
    case "wait":
      return { amount: 1, unit: "hours" }
    case "condition":
      return { filter: { version: 1, op: "and", rules: [{ field: "tags", operator: "has_any", value: [] }] } }
    case "send_webhook":
      return { url: "", headers: {}, body_template: "" }
    case "close_conversation":
    case "block_contact":
    case "unblock_contact":
      return {}
    default:
      return {}
  }
}

/** Contact-field dropdown for "Update Contact Field": built-in columns plus
 *  any account custom fields (stored as `custom:<id>`). */
function ContactFieldSelect({
  value,
  onChange,
  t,
}: {
  value: string
  onChange: (v: string) => void
  t: ReturnType<typeof useTranslations>
}) {
  const customFields = useResource("customFields")
  return (
    <ResourceSelect
      resource={customFields}
      value={value || "name"}
      onChange={onChange}
      label={t("config.fieldLabel")}
      options={[
        ...(["name", "email", "company"] as const).map((f) => ({ value: f, label: t(`fields.${f}`) })),
        ...customFields.items.map((f) => ({ value: `custom:${f.id}`, label: f.field_name, group: t("fields.customFields") })),
      ]}
    />
  )
}

/** Teammate dropdown by name, storing the member's user_id. */
function AgentSelect({
  value,
  onChange,
  t,
}: {
  value: string
  onChange: (v: string) => void
  t: ReturnType<typeof useTranslations>
}) {
  const members = useResource("members")
  return (
    <ResourceSelect
      resource={members}
      value={value}
      onChange={onChange}
      label={t("config.agentLabel")}
      placeholder={t("agents.select")}
      options={members.items.map((m) => ({ value: m.user_id, label: m.full_name || m.email || m.user_id }))}
      emptyText={t("resource.noMembers")}
      createHref="/settings?tab=members"
    />
  )
}

/** The AI agents of the workspace, for the Assign AI agent step. */
function AiAgentPicker({
  value,
  onChange,
  t,
}: {
  value: string
  onChange: (v: string) => void
  t: ReturnType<typeof useTranslations>
}) {
  const agents = useResource("aiAgents")
  return (
    <ResourceSelect
      resource={agents}
      value={value}
      onChange={onChange}
      label={t("config.aiAgentLabel")}
      placeholder={t("config.aiAgentSelect")}
      options={agents.items.map((a) => ({ value: a.id, label: a.name }))}
      emptyText={t("resource.noAiAgents")}
      createHref="/agents"
    />
  )
}

/** Pipeline + stage picker for Create Deal. The automation stores ids because
 *  the engine writes directly to deals, but authors should choose by name. */
function DealPipelineFields({
  pipelineId,
  stageId,
  onChange,
  t,
}: {
  pipelineId: string
  stageId: string
  onChange: (patch: { pipeline_id: string; stage_id: string }) => void
  t: ReturnType<typeof useTranslations>
}) {
  const pipelines = useResource("pipelines")
  const stages = useResource("stages")
  return (
    <>
      <FieldBlock label={t("pipelines.pipelineLabel")}>
        <ResourceSelect
          resource={pipelines}
          value={pipelineId}
          onChange={(next) => onChange({ pipeline_id: next, stage_id: stages.items.find((s) => s.pipeline_id === next)?.id ?? "" })}
          label={t("pipelines.pipelineLabel")}
          placeholder={t("pipelines.selectPipeline")}
          options={pipelines.items.map((p) => ({ value: p.id, label: p.name }))}
          emptyText={t("resource.noPipelines")}
          createHref="/pipelines"
        />
      </FieldBlock>
      <FieldBlock label={t("pipelines.stageLabel")}>
        <ResourceSelect
          resource={stages}
          value={stageId}
          onChange={(next) => onChange({ pipeline_id: pipelineId, stage_id: next })}
          label={t("pipelines.stageLabel")}
          placeholder={pipelineId ? t("pipelines.selectStage") : t("pipelines.selectPipelineFirst")}
          options={stages.items.filter((s) => s.pipeline_id === pipelineId).map((s) => ({ value: s.id, label: s.name }))}
        />
      </FieldBlock>
    </>
  )
}

// ------------------------------------------------------------
// Main builder component
// ------------------------------------------------------------

export function AutomationBuilder({ initial }: { initial: BuilderInitial }) {
  const router = useRouter()
  const t = useTranslations("Automations.builder")
  const isEditing = !!initial.id
  const [state, setState] = useState<BuilderInitial>(initial)
  const [saving, setSaving] = useState(false)
  const [expandedId, setExpandedId] = useState<string | null>(null)

  // --- The AI beside the canvas ---
  const aiEnabled = useFeatureGate()("action.automationAi")
  // Open from the start on an empty new automation, where describing it is the quickest way in.
  const [aiOpen, setAiOpen] = useState(!initial.id && initial.steps.length === 0)
  const [aiBusy, setAiBusy] = useState(false)
  const [beforeAi, setBeforeAi] = useState<BuilderInitial | null>(null)

  // --- Changes made elsewhere (the assistant, the Claude or ChatGPT connector, another tab) ---
  const [elsewhere, setElsewhere] = useState<BuilderInitial | null>(null)
  /** What the server had when we last looked, and what the canvas held when it last matched the server. */
  const seen = useRef(fingerprint(initial))
  const clean = useRef(fingerprint(initial))
  const latest = useRef(state)
  useEffect(() => {
    latest.current = state
  }, [state])

  const fetchSaved = useCallback(async (): Promise<BuilderInitial | null> => {
    if (!initial.id) return null
    const res = await fetch(`/api/automations/${initial.id}`, { cache: "no-store" }).catch(() => null)
    return res?.ok ? fromServer(await res.json()) : null
  }, [initial.id])

  const adopt = useCallback((next: BuilderInitial) => {
    seen.current = clean.current = fingerprint(next)
    setElsewhere(null)
    setBeforeAi(null)
    setState(next)
  }, [])

  useEffect(() => {
    if (!initial.id) return
    const check = async () => {
      const next = await fetchSaved()
      if (!next || fingerprint(next) === seen.current) return
      // Nothing unsaved here: take the new version. Otherwise let the person choose.
      if (fingerprint(latest.current) === clean.current) {
        adopt(next)
        toast.success(t("toasts.updatedElsewhere"))
      } else {
        setElsewhere(next)
      }
    }
    window.addEventListener("focus", check)
    window.addEventListener(AUTOMATIONS_CHANGED, check)
    return () => {
      window.removeEventListener("focus", check)
      window.removeEventListener(AUTOMATIONS_CHANGED, check)
    }
  }, [initial.id, fetchSaved, adopt, t])

  function patchTop<K extends keyof BuilderInitial>(key: K, value: BuilderInitial[K]) {
    setState((s) => ({ ...s, [key]: value }))
  }

  // --- Step tree mutations (immutable) ---

  function updateStep(path: StepPath, updater: (s: BuilderStep) => BuilderStep) {
    setState((s) => ({ ...s, steps: mapAtPath(s.steps, path, updater) }))
  }

  function addStepAt(parent: ParentScope, index: number, type: AutomationStepType) {
    const node: BuilderStep = {
      cid: cid(),
      id: newStepId(),
      step_type: type,
      step_config: blankConfig(type),
      branches: type === "condition" ? { yes: [], no: [] } : undefined,
    }
    setState((s) => ({ ...s, steps: insertAt(s.steps, parent, index, node) }))
    setExpandedId(node.cid)
  }

  function deleteStepAt(path: StepPath) {
    setState((s) => ({ ...s, steps: removeAt(s.steps, path) }))
  }

  function moveStepAt(path: StepPath, direction: -1 | 1) {
    setState((s) => ({ ...s, steps: moveAt(s.steps, path, direction) }))
  }

  async function save() {
    setSaving(true)
    try {
      const payload = {
        name: state.name || t("untitled"),
        description: state.description || null,
        trigger_type: state.trigger_type,
        trigger_config: state.trigger_config,
        is_active: state.is_active,
        steps: toApiSteps(state.steps),
      }

      const res = isEditing
        ? await fetch(`/api/automations/${initial.id}`, {
            method: "PATCH",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(payload),
          })
        : await fetch(`/api/automations`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(payload),
          })

      const body = await res.json().catch(() => ({}))
      if (!res.ok) {
        // If the server blocked activation with validation issues,
        // surface the first concrete problem so the user can fix it
        // without opening DevTools for the full array.
        const firstIssue: { path?: string; message?: string } | undefined =
          body?.issues?.[0]
        if (firstIssue?.message) {
          toast.error(firstIssue.message, {
            description: firstIssue.path ? t("toasts.issueAt", { path: firstIssue.path }) : undefined,
          })
        } else {
          toast.error(body?.error ?? t("toasts.saveFailed"))
        }
        return
      }
      toast.success(isEditing ? t("toasts.saved") : t("toasts.created"))
      clean.current = fingerprint(state)
      setBeforeAi(null)
      setElsewhere(null)
      const stored = await fetchSaved()
      if (stored) seen.current = fingerprint(stored)
      if (!isEditing && body?.automation?.id) {
        router.replace(`/automations/${body.automation.id}/edit`)
      }
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="fixed inset-0 flex flex-col bg-background">
      {/* Top bar. At sub-sm widths the "Active" label is hidden and the
          switch moves to the right of the save button, so the name input
          gets maximum width. */}
      <header className="flex flex-shrink-0 items-center gap-2 border-b border-border bg-card/80 px-3 py-3 sm:gap-3 sm:px-4">
        <button
          type="button"
          onClick={() => router.push("/automations")}
          className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          aria-label={t("backToAutomations")}
        >
          <ArrowLeft className="h-4 w-4" />
        </button>
        <input
          value={state.name}
          onChange={(e) => patchTop("name", e.target.value)}
          placeholder={t("untitled")}
          className="min-w-0 flex-1 rounded-md bg-transparent px-2 py-1 text-sm font-semibold text-foreground placeholder:text-muted-foreground focus:bg-muted focus:outline-none sm:text-base"
        />
        {aiEnabled && (
          <Button variant="outline" onClick={() => setAiOpen((v) => !v)} aria-pressed={aiOpen} aria-label={t("buildWithAi")}>
            <Sparkles className="h-4 w-4" />
            <span className="hidden md:inline">{t("buildWithAi")}</span>
          </Button>
        )}
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <span className="hidden sm:inline">{t("active")}</span>
          <Switch
            checked={state.is_active}
            onCheckedChange={(v) => patchTop("is_active", !!v)}
            aria-label={t("activeAria")}
          />
        </div>
        <Button
          onClick={save}
          disabled={saving || aiBusy}
          className="bg-primary text-primary-foreground hover:bg-primary/90"
        >
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
          {isEditing ? t("save") : t("saveDraft")}
        </Button>
      </header>

      {elsewhere && (
        <div role="alert" className="flex flex-wrap items-center gap-2 border-b border-amber-500/40 bg-amber-500/10 px-4 py-2 text-xs text-foreground">
          <span className="flex-1">{t("elsewhere.message")}</span>
          <Button size="sm" variant="outline" onClick={() => adopt(elsewhere)}>{t("elsewhere.load")}</Button>
          <Button size="sm" variant="ghost" onClick={() => { seen.current = fingerprint(elsewhere); setElsewhere(null) }}>{t("elsewhere.keep")}</Button>
        </div>
      )}

      <div className="relative flex min-h-0 flex-1">
      {/* Canvas. Locked while the AI writes, so its answer cannot overwrite an edit made meanwhile. */}
      <div className={cn("relative flex-1 overflow-y-auto", aiBusy && "opacity-60")} inert={aiBusy}>
        <div className="absolute inset-0 bg-[radial-gradient(circle,var(--border)_1px,transparent_1px)] [background-size:20px_20px] pointer-events-none" />
        <div className="relative mx-auto flex max-w-2xl flex-col items-center gap-0 px-4 py-10">
          <AutomationContext.Provider value={{ type: state.trigger_type, config: state.trigger_config, steps: state.steps }}>
            <TriggerCard
              type={state.trigger_type}
              config={state.trigger_config}
              stepTypes={allStepTypes(state.steps)}
              // Another trigger's settings (channels, tags, schedule) do not carry over.
              onTypeChange={(tVal) => setState((s) => ({ ...s, trigger_type: tVal, trigger_config: {} }))}
              onConfigChange={(c) => patchTop("trigger_config", c)}
            />
            <StepList
              steps={state.steps}
              basePath={[]}
              scope={{ kind: "root" }}
              expandedId={expandedId}
              setExpandedId={setExpandedId}
              updateStep={updateStep}
              addStepAt={addStepAt}
              deleteStepAt={deleteStepAt}
              moveStepAt={moveStepAt}
            />
          </AutomationContext.Provider>
        </div>
      </div>
      {aiEnabled && (
        // Kept mounted when closed, so the conversation is still there on reopening.
        <div className={cn("absolute inset-y-0 end-0 z-20 w-full border-s border-border sm:w-80 lg:static lg:w-96", !aiOpen && "hidden")}>
          <AutomationAiPanel
            getDraft={() => toDraft(state)}
            onDraft={(draft) => {
              setBeforeAi(state)
              setExpandedId(null)
              setState((s) => applyDraft(s, draft, () => ({ cid: cid(), id: newStepId() })))
            }}
            onUndo={() => {
              if (beforeAi) setState((s) => ({ ...beforeAi, is_active: s.is_active }))
              setBeforeAi(null)
            }}
            canUndo={!!beforeAi}
            busy={aiBusy}
            onBusy={setAiBusy}
            onClose={() => setAiOpen(false)}
            live={state.is_active}
          />
        </div>
      )}
      </div>
    </div>
  )
}

function allStepTypes(steps: BuilderStep[]): AutomationStepType[] {
  return steps.flatMap((s) => [s.step_type, ...allStepTypes([...(s.branches?.yes ?? []), ...(s.branches?.no ?? [])])])
}

// ------------------------------------------------------------
// Step list + card + connectors
// ------------------------------------------------------------

interface StepListProps {
  steps: BuilderStep[]
  /**
   * Path of the step that owns this list - `[]` for the root canvas,
   * the condition's own path for a branch column. Combined with
   * `scope` by `childPath` to address each child.
   */
  basePath: StepPath
  /** Which bucket this list reads and writes. */
  scope: ParentScope
  expandedId: string | null
  setExpandedId: (id: string | null) => void
  updateStep: (path: StepPath, updater: (s: BuilderStep) => BuilderStep) => void
  addStepAt: (parent: ParentScope, index: number, type: AutomationStepType) => void
  deleteStepAt: (path: StepPath) => void
  moveStepAt: (path: StepPath, direction: -1 | 1) => void
}

function StepList(props: StepListProps) {
  const { steps, basePath, scope, ...rest } = props

  return (
    <div className="flex w-full flex-col items-center">
      <AddButton onPick={(t) => props.addStepAt(scope, 0, t)} />
      {steps.map((step, idx) => (
        <StepRenderer
          key={step.cid}
          step={step}
          index={idx}
          total={steps.length}
          basePath={basePath}
          scope={scope}
          {...rest}
        />
      ))}
    </div>
  )
}

function StepRenderer({
  step,
  index,
  total,
  scope,
  basePath,
  ...props
}: {
  step: BuilderStep
  index: number
  total: number
  scope: ParentScope
  basePath: StepPath
} & Omit<StepListProps, "steps" | "basePath" | "scope">) {
  const t = useTranslations("Automations.builder")
  const path = childPath(basePath, scope, index)
  const meta = STEP_META[step.step_type]
  const Icon = meta.icon
  const expanded = props.expandedId === step.cid
  const isCondition = step.step_type === "condition"
  const nested = basePath.length > 0
  // Card widths on mobile fill the full canvas column (max-w-2xl px-4
  // still keeps them reasonable). On sm+ fixed widths come back so the
  // flow visual stays recognisable - but only at the top level: a
  // branch column is a fraction of its condition's width, so a 320px
  // card inside one overflowed its own column and dragged the editor's
  // controls out of reach (issue #474). Nested cards fill the column
  // they were given instead.
  //
  // A condition is wider than a plain step because it has to hold two
  // branch columns side by side; 600px (the canvas is max-w-2xl, i.e.
  // 640px of content) leaves each branch ~294px - near enough to the
  // 320px a step gets at the top level for the same editors to fit.
  const width = nested
    ? "w-full"
    : isCondition
      ? "w-full max-w-[600px] sm:w-[600px]"
      : "w-full max-w-[320px] sm:w-80"

  return (
    <>
      <div className={cn("z-10 flex min-w-0 flex-col", width)}>
        <div
          className={cn(
            "rounded-lg border border-border border-l-4 bg-card shadow-lg",
            meta.border,
          )}
        >
          <button
            type="button"
            onClick={() => props.setExpandedId(expanded ? null : step.cid)}
            className="flex w-full items-center gap-3 px-4 py-3 text-left"
          >
            <GripVertical className="h-4 w-4 flex-shrink-0 text-muted-foreground" aria-hidden />
            <div className="flex h-8 w-8 items-center justify-center rounded-md bg-muted text-muted-foreground">
              <Icon className="h-4 w-4" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-[11px] uppercase tracking-wide text-muted-foreground">
                {isCondition ? t("kindCondition") : step.step_type === "wait" ? t("kindWait") : t("kindAction")}
              </div>
              <div className="truncate text-sm font-medium text-foreground">{t(`steps.${meta.label}`)}</div>
              <div className="truncate text-[11px] text-muted-foreground">{previewFor(step, t)}</div>
            </div>
            <ChevronDown
              className={cn("h-4 w-4 text-muted-foreground transition-transform", expanded && "rotate-180")}
            />
          </button>
          {expanded && (
            <div className="border-t border-border px-4 py-3">
              <StepEditor
                step={step}
                onChange={(next) => props.updateStep(path, () => next)}
              />
              <div className="mt-3 flex items-center justify-between gap-2 border-t border-border pt-3">
                <div className="flex gap-1">
                  <Button
                    variant="ghost"
                    size="icon"
                    disabled={index === 0}
                    aria-label={t("moveUp")}
                    onClick={() => props.moveStepAt(path, -1)}
                  >
                    <ArrowUp className="h-4 w-4" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    disabled={index === total - 1}
                    aria-label={t("moveDown")}
                    onClick={() => props.moveStepAt(path, 1)}
                  >
                    <ArrowDown className="h-4 w-4" />
                  </Button>
                </div>
                <Button
                  variant="destructive"
                  size="sm"
                  onClick={() => props.deleteStepAt(path)}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  {t("delete")}
                </Button>
              </div>
            </div>
          )}
        </div>

        {isCondition && (
          <ConditionBranches step={step} path={path} {...props} />
        )}
      </div>

      {/* A condition branches into Yes/No (rendered above by
          ConditionBranches), so it has no linear "continue" path, adding
          the trailing connector here would produce a spurious third output. */}
      {!isCondition && (
        <AddButton onPick={(t) => props.addStepAt(scope, index + 1, t)} />
      )}
    </>
  )
}

function ConditionBranches({
  step,
  path,
  ...props
}: {
  step: BuilderStep
  /** The condition's OWN path. Children hang off it, one marker each. */
  path: StepPath
} & Omit<StepListProps, "steps" | "basePath" | "scope">) {
  const t = useTranslations("Automations.builder")
  const yes = step.branches?.yes ?? []
  const no = step.branches?.no ?? []
  return (
    // Stack Yes/No vertically until THIS CARD is wide enough for two
    // columns. A viewport breakpoint can't tell: a condition nested in
    // a branch is a fraction of the screen, and `sm:grid-cols-2` split
    // it anyway, leaving two columns too narrow to render a step in.
    <div className="@container mt-3 w-full">
      <div className="grid grid-cols-1 gap-3 @sm:grid-cols-2">
        <BranchColumn label={t("branches.yes")} color="text-primary">
          <StepList
            {...props}
            steps={yes}
            basePath={path}
            scope={{ kind: "branch", parentCid: step.cid, branch: "yes" }}
          />
        </BranchColumn>
        <BranchColumn label={t("branches.no")} color="text-rose-400">
          <StepList
            {...props}
            steps={no}
            basePath={path}
            scope={{ kind: "branch", parentCid: step.cid, branch: "no" }}
          />
        </BranchColumn>
      </div>
    </div>
  )
}

function BranchColumn({
  label,
  color,
  children,
}: {
  label: string
  color: string
  children: React.ReactNode
}) {
  return (
    <div className="flex min-w-0 flex-col items-center">
      <div className={cn("mb-2 text-[11px] font-semibold uppercase", color)}>{label}</div>
      {children}
    </div>
  )
}

function AddButton({ onPick }: { onPick: (t: AutomationStepType) => void }) {
  const featureOn = useFeatureGate()
  const t = useTranslations("Automations.builder")
  return (
    <div className="relative flex flex-col items-center">
      <div className="h-4 w-[2px] bg-border" aria-hidden />
      <DropdownMenu>
        <DropdownMenuTrigger
          className="flex h-8 w-8 items-center justify-center rounded-full border-2 border-dashed border-border bg-background text-muted-foreground transition-colors hover:border-primary hover:bg-primary/10 hover:text-primary data-[popup-open]:border-primary data-[popup-open]:bg-primary/20 data-[popup-open]:text-primary"
          aria-label={t("addStep")}
        >
          <Plus className="h-4 w-4" />
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          className="max-h-80 min-w-56 overflow-y-auto border-border bg-popover"
        >
          {ADDABLE_STEPS.filter((tp) => (tp !== "send_template" || featureOn("action.automationTemplateStep")) && (tp !== "send_email" || featureOn("action.emailCampaign")) && (tp !== "send_sms" || featureOn("action.smsCampaign"))).map((tp) => {
            const Icon = STEP_META[tp].icon
            return (
              <DropdownMenuItem key={tp} onClick={() => onPick(tp)}>
                <Icon className="h-4 w-4" />
                {t(`steps.${STEP_META[tp].label}`)}
              </DropdownMenuItem>
            )
          })}
        </DropdownMenuContent>
      </DropdownMenu>
      <div className="h-4 w-[2px] bg-border" aria-hidden />
    </div>
  )
}

// ------------------------------------------------------------
// Per-step config editor
// ------------------------------------------------------------

/** What the condition editor needs from the rest of the automation. */
const AutomationContext = createContext<{ type: AutomationTriggerType; config: Record<string, unknown>; steps: BuilderStep[] }>({
  type: "new_message_received",
  config: {},
  steps: [],
})

/** Form answers every submission carries; custom fields add their own keys. */
const FORM_ANSWERS = ["name", "email", "phone", "company", "message", "qualified", "form_name"]

function ConditionEditor({
  step,
  onChange,
}: {
  step: BuilderStep
  onChange: (s: BuilderStep) => void
}) {
  const tc = useTranslations("Conditions")
  const automation = useContext(AutomationContext)
  const customFields = useResource("customFields")
  const rules = automationCondition(step.step_config)
  return (
    <>
      <ConditionRulesEditor
        value={rules}
        onChange={(next) => onChange({ ...step, step_config: { ...next } })}
        messageFields
        answers={[...FORM_ANSWERS, ...customFields.items.flatMap((f) => (f.key ? [f.key] : []))]}
        replies={replyChoices(automation.steps, step.cid, automation.config)}
      />
      {conditionWarnings(rules.filter, automation.type, automation.config).map((key) => (
        <p key={key} className="mt-2 rounded-md bg-amber-500/10 px-3 py-2 text-[11px] text-amber-700 dark:text-amber-300">
          {tc(key)}
        </p>
      ))}
    </>
  )
}

function StepEditor({
  step,
  onChange,
}: {
  step: BuilderStep
  onChange: (s: BuilderStep) => void
}) {
  const t = useTranslations("Automations.builder")
  const cfg = step.step_config
  const set = (patch: Record<string, unknown>) =>
    onChange({ ...step, step_config: { ...cfg, ...patch } })

  switch (step.step_type) {
    case "send_message":
      return (
        <>
          <FieldBlock label={t("config.messageText")}>
            <MessageTextField
              value={(cfg.text as string) ?? ""}
              onChange={(text) => set({ text })}
              placeholder={t("config.placeholderMessageText")}
            />
          </FieldBlock>
          <WhatsAppFromField value={(cfg.whatsapp_config_id as string) ?? ""} onChange={(v) => set({ whatsapp_config_id: v })} />
        </>
      )
    case "send_buttons":
    case "send_list":
      // The whole step_config IS the interactive payload; the shared
      // builder edits it in place (and enforces Meta's limits + preview).
      // `wait_for_reply` rides on the step_config beside the payload. The
      // composer rebuilds the payload from scratch when switching between
      // buttons and list, so re-attach it on every change.
      return (
        <>
          <InteractiveBuilder
            value={asInteractive(cfg)}
            previewText={sampleText}
            renderText={({ field, ...props }) => (
              <MessageTextField {...props} rows={field === "body" ? 3 : 1} singleLine={field !== "body"} />
            )}
            onChange={(payload) =>
              onChange({
                ...step,
                step_config: {
                  ...toStepConfig(payload),
                  ...(cfg.wait_for_reply ? { wait_for_reply: true } : {}),
                  ...(cfg.whatsapp_config_id ? { whatsapp_config_id: cfg.whatsapp_config_id } : {}),
                },
              })
            }
          />
          <label className="flex items-start gap-2 text-xs text-foreground">
            <input
              type="checkbox"
              checked={cfg.wait_for_reply === true}
              onChange={(e) => set({ wait_for_reply: e.target.checked })}
              className="mt-0.5 h-3.5 w-3.5 accent-primary"
            />
            <span>
              {t("config.waitForReply")}
              <span className="block text-muted-foreground">
                {t("config.waitForReplyHint")}
              </span>
            </span>
          </label>
          <WhatsAppFromField value={(cfg.whatsapp_config_id as string) ?? ""} onChange={(v) => set({ whatsapp_config_id: v })} />
        </>
      )
    case "send_template":
      return (
        <>
          <SendTemplateFields config={cfg} onChange={set} />
          <WhatsAppFromField value={(cfg.whatsapp_config_id as string) ?? ""} onChange={(v) => set({ whatsapp_config_id: v })} />
        </>
      )
    case "send_email":
      return <EmailStepFields config={cfg} onChange={set} />
    case "send_sms":
      return <SmsStepFields config={cfg} onChange={set} />
    case "add_tag":
    case "remove_tag":
      return (
        <FieldBlock label={t("config.tagLabel")}>
          <TagMultiSelect value={tagIdsOf(cfg)} onChange={(tag_ids) => set({ tag_ids, tag_id: undefined })} />
        </FieldBlock>
      )
    case "assign_conversation":
      return (
        <>
          <FieldBlock label={t("config.modeLabel")}>
            <select
              value={(cfg.mode as string) ?? "round_robin"}
              onChange={(e) => set({ mode: e.target.value })}
              className="w-full rounded-md border border-border bg-muted px-2 py-1.5 text-sm text-foreground"
            >
              <option value="round_robin">{t("config.modes.round_robin")}</option>
              <option value="specific">{t("config.modes.specific")}</option>
            </select>
          </FieldBlock>
          {cfg.mode === "specific" && (
            <FieldBlock label={t("config.agentLabel")}>
              <AgentSelect
                value={(cfg.agent_id as string) ?? ""}
                onChange={(v) => set({ agent_id: v })}
                t={t}
              />
            </FieldBlock>
          )}
        </>
      )
    case "assign_ai_agent":
      return (
        <FieldBlock label={t("config.aiAgentLabel")}>
          <AiAgentPicker value={(cfg.agent_id as string) ?? ""} onChange={(v) => set({ agent_id: v })} t={t} />
        </FieldBlock>
      )
    case "update_contact_field":
      return (
        <>
          <FieldBlock label={t("config.fieldLabel")}>
            <ContactFieldSelect
              value={(cfg.field as string) ?? "name"}
              onChange={(v) => set({ field: v })}
              t={t}
            />
          </FieldBlock>
          <FieldBlock label={t("config.valueLabel")}>
            <Input
              value={(cfg.value as string) ?? ""}
              onChange={(e) => set({ value: e.target.value })}
              placeholder={t.raw("config.placeholderValue")}
              className="bg-muted text-foreground"
            />
          </FieldBlock>
        </>
      )
    case "create_deal":
      return (
        <>
          <DealPipelineFields
            pipelineId={(cfg.pipeline_id as string) ?? ""}
            stageId={(cfg.stage_id as string) ?? ""}
            onChange={(patch) => set(patch)}
            t={t}
          />
          <FieldBlock label={t("config.titleLabel")}>
            <Input
              value={(cfg.title as string) ?? ""}
              onChange={(e) => set({ title: e.target.value })}
              className="bg-muted text-foreground"
            />
          </FieldBlock>
          <FieldBlock label={t("config.valueLabel")}>
            <Input
              type="number"
              value={(cfg.value as number) ?? 0}
              onChange={(e) => set({ value: Number(e.target.value) })}
              className="bg-muted text-foreground"
            />
          </FieldBlock>
        </>
      )
    case "wait":
      return (
        <div className="grid grid-cols-2 gap-2">
          <FieldBlock label={t("config.amountLabel")}>
            <Input
              type="number"
              min={1}
              value={(cfg.amount as number) ?? 1}
              onChange={(e) => set({ amount: Math.max(1, Number(e.target.value)) })}
              className="bg-muted text-foreground"
            />
          </FieldBlock>
          <FieldBlock label={t("config.unitLabel")}>
            <select
              value={(cfg.unit as string) ?? "hours"}
              onChange={(e) => set({ unit: e.target.value })}
              className="w-full rounded-md border border-border bg-muted px-2 py-1.5 text-sm text-foreground"
            >
              <option value="minutes">{t("config.units.minutes")}</option>
              <option value="hours">{t("config.units.hours")}</option>
              <option value="days">{t("config.units.days")}</option>
            </select>
          </FieldBlock>
        </div>
      )
    case "condition":
      return <ConditionEditor step={step} onChange={onChange} />
    case "send_webhook":
      return (
        <>
          <FieldBlock label={t("config.urlLabel")}>
            <Input
              value={(cfg.url as string) ?? ""}
              onChange={(e) => set({ url: e.target.value })}
              className="bg-muted text-foreground"
            />
          </FieldBlock>
          <FieldBlock label={t("config.bodyTemplateLabel")}>
            <Textarea
              value={(cfg.body_template as string) ?? ""}
              onChange={(e) => set({ body_template: e.target.value })}
              className="min-h-20 bg-muted font-mono text-xs text-foreground"
            />
          </FieldBlock>
        </>
      )
    case "close_conversation":
      return (
        <p className="text-xs text-muted-foreground">
          {t("config.closeConversationHint", { defaultValue: "Sets the conversation status to \"closed\". No configuration needed." })}
        </p>
      )
    case "block_contact":
      return <p className="text-xs text-muted-foreground">{t("config.blockContactHint")}</p>
    case "unblock_contact":
      return <p className="text-xs text-muted-foreground">{t("config.unblockContactHint")}</p>
    default:
      return null
  }
}

function previewFor(
  step: BuilderStep,
  t: ReturnType<typeof useTranslations>,
): string {
  switch (step.step_type) {
    case "send_message":
      return (step.step_config.text as string) || t("preview.noText")
    case "send_buttons":
    case "send_list": {
      const preview =
        interactivePayloadPreviewText(asInteractive(step.step_config)) || t("preview.noBody")
      return step.step_config.wait_for_reply
        ? t("preview.withWaitForReply", { preview })
        : preview
    }
    case "send_template":
      return (step.step_config.template_name as string) || t("preview.pickTemplate")
    case "send_email":
    case "send_sms":
      return (step.step_config.template_id as string) ? t(step.step_type === "send_sms" ? "preview.smsTemplate" : "preview.emailTemplate") : t("preview.pickTemplate")
    case "wait": {
      const unit = (step.step_config.unit as string | undefined) ?? ""
      const unitLabel =
        unit === "minutes" || unit === "hours" || unit === "days"
          ? t(`preview.units.${unit}`)
          : unit
      return t("preview.wait", {
        amount: String(step.step_config.amount ?? "?"),
        unit: unitLabel,
      })
    }
    case "condition":
      return t("preview.rules", { count: automationCondition(step.step_config).filter.rules.length })
    case "send_webhook":
      return (step.step_config.url as string) || t("preview.noUrl")
    default:
      return ""
  }
}

// ------------------------------------------------------------
// Serialize builder tree → API payload (flattened shape)
// ------------------------------------------------------------

interface ApiStep {
  id?: string
  step_type: string
  step_config: Record<string, unknown>
  branches?: { yes?: ApiStep[]; no?: ApiStep[] }
}

export function toApiSteps(steps: BuilderStep[]): ApiStep[] {
  return steps.map((s) => ({
    ...(s.id ? { id: s.id } : {}),
    step_type: s.step_type,
    step_config: s.step_config,
    branches: s.branches
      ? { yes: toApiSteps(s.branches.yes), no: toApiSteps(s.branches.no) }
      : undefined,
  }))
}

/**
 * Convert server-returned step tree (from loadStepsTree) into the
 * builder-local shape with client ids.
 */
export interface ServerStepNode {
  id: string
  step_type: string
  step_config: Record<string, unknown>
  branches: { yes: ServerStepNode[]; no: ServerStepNode[] }
}

/** GET /api/automations/[id] as the builder holds it. */
export function fromServer(body: { automation: Record<string, unknown>; steps?: ServerStepNode[] }): BuilderInitial {
  const a = body.automation
  return {
    id: a.id as string,
    name: (a.name as string | null) ?? "",
    description: (a.description as string | null) ?? "",
    trigger_type: a.trigger_type as AutomationTriggerType,
    trigger_config: (a.trigger_config as Record<string, unknown> | null) ?? {},
    is_active: !!a.is_active,
    steps: fromServerSteps(body.steps ?? []),
  }
}

export function fromServerSteps(nodes: ServerStepNode[]): BuilderStep[] {
  return nodes.map((n) => ({
    cid: cid(),
    id: n.id,
    step_type: n.step_type as AutomationStepType,
    step_config: n.step_config ?? {},
    branches:
      n.step_type === "condition"
        ? {
            yes: fromServerSteps(n.branches?.yes ?? []),
            no: fromServerSteps(n.branches?.no ?? []),
          }
        : undefined,
  }))
}
