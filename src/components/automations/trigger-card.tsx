"use client"

import { useEffect, useState } from "react"
import { useTranslations } from "next-intl"
import { ChevronDown, Zap } from "lucide-react"

import { ChannelChips } from "@/components/automations/channel-chips"
import { ScheduleBuilder } from "@/components/automations/schedule-builder"
import { TagMultiSelect } from "@/components/automations/tag-multi-select"
import { Input } from "@/components/ui/input"
import { useAuth } from "@/hooks/use-auth"
import { channelsFor, tagIdsOf, triggerChannels } from "@/lib/automations/trigger-config"
import { createClient } from "@/lib/supabase/client"
import { cn } from "@/lib/utils"
import type {
  AccountMember,
  AutomationStepType,
  AutomationTriggerType,
  KeywordMatchTriggerConfig,
  Tag,
} from "@/types"

const TRIGGER_OPTIONS: AutomationTriggerType[] = [
  "new_message_received",
  "first_inbound_message",
  "keyword_match",
  "interactive_reply",
  "new_contact_created",
  "conversation_assigned",
  "tag_added",
  "form_submitted",
  "time_based",
]

const SELECT = "w-full rounded-md border border-border bg-muted px-2 py-1.5 text-sm text-foreground focus:border-primary focus:outline-none"
const LABEL = "mb-1 block text-xs font-medium text-muted-foreground"

export interface TriggerCardProps {
  type: AutomationTriggerType
  config: Record<string, unknown>
  /** Every step in the automation, to warn about ones the trigger cannot carry. */
  stepTypes: AutomationStepType[]
  onTypeChange: (t: AutomationTriggerType) => void
  onConfigChange: (c: Record<string, unknown>) => void
  tags: Tag[]
  members: AccountMember[]
}

/** Why some steps may not work with this trigger (message keys under triggerConfig). */
export function triggerWarnings(type: AutomationTriggerType, config: Record<string, unknown>, stepTypes: AutomationStepType[]): string[] {
  const has = (...wanted: AutomationStepType[]) => stepTypes.some((s) => wanted.includes(s))
  const channels = channelsFor(type).length > 0 ? triggerChannels(config) : []
  const out: string[] = []
  if (channels.includes("email") && has("send_buttons", "send_list")) out.push("warnEmailButtons")
  if ((channels.includes("email") || channels.includes("web_chat")) && has("send_template")) out.push("warnTemplate")
  if (type === "time_based" && has("send_message", "send_buttons", "send_list")) out.push("warnWindow")
  return out
}

export function TriggerCard({ type, config, stepTypes, onTypeChange, onConfigChange, tags, members }: TriggerCardProps) {
  const t = useTranslations("Automations.builder")
  const tc = useTranslations("Automations.builder.triggerConfig")
  const { channels } = useAuth()
  const [open, setOpen] = useState(false)
  const hasButtons = !channels || channels.includes("whatsapp") || channels.includes("web_chat")
  const options = TRIGGER_OPTIONS.filter((o) => o !== "interactive_reply" || hasButtons || type === o)
  const allowed = channelsFor(type)

  return (
    <div className="z-10 w-full max-w-[384px] sm:w-96">
      <div className="rounded-lg border border-border border-l-4 border-l-blue-500 bg-card shadow-lg">
        <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className="flex w-full items-center gap-3 px-4 py-3 text-left">
          <div className="flex h-8 w-8 items-center justify-center rounded-md bg-blue-500/10 text-blue-400">
            <Zap className="h-4 w-4" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-[11px] uppercase tracking-wide text-blue-700 dark:text-blue-300">{t("trigger")}</div>
            <div className="truncate text-sm font-medium text-foreground">{t(`triggers.${type}.label`)}</div>
          </div>
          <ChevronDown className={cn("h-4 w-4 text-muted-foreground transition-transform", open && "rotate-180")} />
        </button>
        {open && (
          <div className="space-y-3 border-t border-border px-4 py-3">
            <div>
              <label className={LABEL}>{t("triggerType")}</label>
              <select value={type} onChange={(e) => onTypeChange(e.target.value as AutomationTriggerType)} className={SELECT} aria-label={t("triggerType")}>
                {options.map((o) => (
                  <option key={o} value={o}>
                    {t(`triggers.${o}.label`)}
                  </option>
                ))}
              </select>
              <p className="mt-1 text-[11px] text-muted-foreground">{t(`triggers.${type}.hint`)}</p>
            </div>
            {allowed.length > 0 && (
              <ChannelChips allowed={allowed} value={triggerChannels(config)} onChange={(c) => onConfigChange({ ...config, channels: c })} />
            )}
            {type === "keyword_match" && (
              <KeywordMatchConfig config={config as unknown as KeywordMatchTriggerConfig} onChange={(c) => onConfigChange({ ...config, ...c })} t={t} />
            )}
            {type === "interactive_reply" && <InteractiveReplyConfig config={config} onChange={onConfigChange} t={t} />}
            {type === "form_submitted" && (
              <div>
                <label className={LABEL}>{t("config.formLabel")}</label>
                <FormSelect value={(config.form_id as string) ?? ""} onChange={(v) => onConfigChange({ ...config, form_id: v || undefined })} t={t} />
              </div>
            )}
            {type === "tag_added" && (
              <div>
                <label className={LABEL}>{tc("tags")}</label>
                <TagMultiSelect tags={tags} value={tagIdsOf(config)} onChange={(tag_ids) => onConfigChange({ tag_ids })} />
              </div>
            )}
            {type === "conversation_assigned" && (
              <div>
                <label className={LABEL}>{tc("assignedTo")}</label>
                <select
                  value={(config.agent_id as string) ?? ""}
                  onChange={(e) => onConfigChange({ agent_id: e.target.value || undefined })}
                  className={SELECT}
                  aria-label={tc("assignedTo")}
                >
                  <option value="">{tc("anyone")}</option>
                  {members.map((m) => (
                    <option key={m.user_id} value={m.user_id}>
                      {m.full_name || m.email || m.user_id}
                    </option>
                  ))}
                </select>
              </div>
            )}
            {type === "time_based" && <ScheduleBuilder config={config} onChange={onConfigChange} tags={tags} />}
            {triggerWarnings(type, config, stepTypes).map((key) => (
              <p key={key} className="rounded-md bg-amber-500/10 px-3 py-2 text-[11px] text-amber-700 dark:text-amber-300">
                {tc(key)}
              </p>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

function FormSelect({
  value,
  onChange,
  t,
}: {
  value: string
  onChange: (v: string) => void
  t: ReturnType<typeof useTranslations>
}) {
  const [forms, setForms] = useState<{ id: string; name: string }[]>([])
  useEffect(() => {
    let cancelled = false
    void (async () => {
      const { data } = await createClient().from("forms").select("id, name").is("archived_at", null).order("name")
      if (!cancelled) setForms((data as { id: string; name: string }[] | null) ?? [])
    })()
    return () => {
      cancelled = true
    }
  }, [])
  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="w-full rounded-md border border-border bg-muted px-2 py-1.5 text-sm text-foreground"
    >
      <option value="">{t("config.formAny")}</option>
      {forms.map((f) => (
        <option key={f.id} value={f.id}>
          {f.name}
        </option>
      ))}
    </select>
  )
}

function KeywordMatchConfig({
  config,
  onChange,
  t,
}: {
  config: KeywordMatchTriggerConfig
  onChange: (c: Record<string, unknown>) => void
  t: ReturnType<typeof useTranslations>
}) {
  const keywords = config?.keywords ?? []
  // Keep a local draft string so the comma and trailing space aren't
  // stripped on every keystroke (which made multi-word, comma-separated
  // entry like "SEO, search engine optimization" impossible to type).
  // We only parse into the keywords array on blur, then re-display the
  // cleaned, rejoined form. Seeded once on mount; this component remounts
  // when the trigger type changes, so the seed stays in sync.
  const [draft, setDraft] = useState(keywords.join(", "))

  // Persist the default the <select> displays. The dropdown falls back to
  // "contains" for display, but leaving it untouched would otherwise omit
  // match_type from the saved config - and activation validation then
  // rejected it (trigger.match_type). Seed once on mount; the component
  // remounts when the trigger type changes, matching the keywords draft.
  useEffect(() => {
    if (config?.match_type == null) {
      onChange({ ...config, match_type: "contains" })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function commit() {
    const parsed = draft
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
    setDraft(parsed.join(", "))
    onChange({ ...config, keywords: parsed })
  }

  return (
    <div className="space-y-2">
      <div>
        <label className="mb-1 block text-xs font-medium text-muted-foreground">
          {t("keywords")}
        </label>
        <Input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault()
              commit()
            }
          }}
          placeholder={t("keywordsHint")}
          className="bg-muted text-foreground"
        />
      </div>
      <div>
        <label className="mb-1 block text-xs font-medium text-muted-foreground">
          {t("config.matchType")}
        </label>
        <select
          value={config?.match_type ?? "contains"}
          onChange={(e) =>
            onChange({
              ...config,
              match_type: e.target.value as "exact" | "contains" | "word",
            })
          }
          className="w-full rounded-md border border-border bg-muted px-2 py-1.5 text-sm text-foreground focus:outline-none"
        >
          <option value="contains">{t("config.matchContains")}</option>
          <option value="word">{t("config.matchWord")}</option>
          <option value="exact">{t("config.matchExact")}</option>
        </select>
        {/* Only worth explaining for `word` - "contains" and "exact" read
            for themselves, and this is the one that changes which messages
            fire an automation in a way that isn't obvious. */}
        {config?.match_type === "word" && (
          <p className="mt-1 text-xs text-muted-foreground">
            {t("config.matchWordHint")}
          </p>
        )}
      </div>
    </div>
  )
}

function InteractiveReplyConfig({
  config,
  onChange,
  t,
}: {
  config: Record<string, unknown>
  onChange: (c: Record<string, unknown>) => void
  t: ReturnType<typeof useTranslations>
}) {
  const ids = (config?.reply_ids as string[] | undefined) ?? []
  // Same local-draft-then-commit pattern as KeywordMatchConfig so
  // commas + spaces survive keystrokes.
  const [draft, setDraft] = useState(ids.join(", "))

  function commit() {
    const parsed = draft
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
    setDraft(parsed.join(", "))
    onChange({ ...config, reply_ids: parsed })
  }

  return (
    <div>
      <label className="mb-1 block text-xs font-medium text-muted-foreground">
        {t("replyIds")}
      </label>
      <Input
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault()
            commit()
          }
        }}
        placeholder={t("replyIdsHint")}
        className="bg-muted font-mono text-foreground"
      />
      <p className="mt-1 text-[11px] text-muted-foreground">{t("replyIdsHelp")}</p>
    </div>
  )
}
