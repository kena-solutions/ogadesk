"use client"

// The AI beside the canvas: describe an automation or ask for a change, and the trigger and steps update in place.
// It never saves. "Undo" puts back the canvas as it was before the last answer.

import { useState } from "react"
import { Loader2, Send, Sparkles, Undo2, X } from "lucide-react"
import { useTranslations } from "next-intl"

import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import type { AiBuilderResult, AiTurn, AutomationDraft } from "@/lib/automations/ai-builder"

const ERRORS = ["ai_plan_feature", "ai_credits_exhausted", "ai_unavailable", "ai_bad_output", "ai_too_big", "too_long", "rate_limited"] as const
const EXAMPLES = ["welcome", "followUp", "tag"] as const

interface Message extends AiTurn {
  issues: string[]
  changed: boolean
}

export function AutomationAiPanel({
  getDraft,
  onDraft,
  onUndo,
  canUndo,
  busy,
  onBusy,
  onClose,
  live,
}: {
  getDraft: () => AutomationDraft
  onDraft: (draft: AutomationDraft) => void
  onUndo: () => void
  canUndo: boolean
  busy: boolean
  onBusy: (busy: boolean) => void
  onClose: () => void
  /** The automation is switched on: saving takes effect at once. */
  live: boolean
}) {
  const t = useTranslations("Automations.ai")
  const [text, setText] = useState("")
  const [messages, setMessages] = useState<Message[]>([])
  const [pending, setPending] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function send(instruction: string) {
    const asked = instruction.trim()
    if (!asked || busy) return
    onBusy(true)
    setPending(asked)
    setError(null)
    setText("")
    try {
      const res = await fetch("/api/automations/ai", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ instruction: asked, draft: getDraft(), history: messages.map((m) => ({ instruction: m.instruction, reply: m.reply })) }),
      })
      const body = (await res.json().catch(() => null)) as (Partial<AiBuilderResult> & { error?: string }) | null
      if (!res.ok || !body) {
        const code = res.status === 429 ? "rate_limited" : ERRORS.find((e) => e === body?.error)
        setError(t(`errors.${code ?? "generic"}`))
        setText(asked)
        return
      }
      if (body.draft) onDraft(body.draft)
      setMessages((m) => [...m, { instruction: asked, reply: body.reply || t("done"), issues: body.issues ?? [], changed: !!body.draft }])
    } catch {
      setError(t("errors.generic"))
      setText(asked)
    } finally {
      setPending(null)
      onBusy(false)
    }
  }

  const last = messages.length - 1

  return (
    <aside className="flex h-full min-h-0 flex-col bg-card" aria-label={t("title")}>
      <header className="flex items-center gap-2 border-b border-border px-3 py-2.5">
        <Sparkles className="h-4 w-4 text-primary" />
        <h2 className="flex-1 text-sm font-semibold text-foreground">{t("title")}</h2>
        <button type="button" onClick={onClose} aria-label={t("close")} className="flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground">
          <X className="h-4 w-4" />
        </button>
      </header>

      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3 text-sm" aria-live="polite">
        {messages.length === 0 && !pending && (
          <div className="space-y-2">
            <p className="text-muted-foreground">{t("intro")}</p>
            {EXAMPLES.map((key) => (
              <button key={key} type="button" onClick={() => setText(t(`examples.${key}`))} className="block w-full rounded-md border border-border px-3 py-2 text-start text-xs text-foreground hover:bg-muted">
                {t(`examples.${key}`)}
              </button>
            ))}
          </div>
        )}
        {messages.map((m, i) => (
          <div key={i} className="space-y-2">
            <p className="ms-6 whitespace-pre-wrap rounded-lg bg-primary/10 px-3 py-2 text-foreground">{m.instruction}</p>
            <div className="space-y-1.5">
              <p className="whitespace-pre-wrap text-foreground">{m.reply}</p>
              {m.changed && i === last && (
                <>
                  {m.issues.length > 0 && (
                    <div className="rounded-md border border-amber-500/40 bg-amber-500/10 px-2.5 py-2 text-xs text-foreground">
                      <p className="font-medium">{t("stillNeeded")}</p>
                      <ul className="mt-1 list-disc ps-4">
                        {m.issues.map((issue) => <li key={issue}>{issue}</li>)}
                      </ul>
                    </div>
                  )}
                  <p className="text-xs text-muted-foreground">{live ? t("notSavedLive") : t("notSaved")}</p>
                  {canUndo && (
                    <Button variant="outline" size="sm" onClick={onUndo} disabled={busy}>
                      <Undo2 className="h-3.5 w-3.5" />
                      {t("undo")}
                    </Button>
                  )}
                </>
              )}
            </div>
          </div>
        ))}
        {pending && (
          <div className="space-y-2">
            <p className="ms-6 whitespace-pre-wrap rounded-lg bg-primary/10 px-3 py-2 text-foreground">{pending}</p>
            <p className="flex items-center gap-2 text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              {t("working")}
            </p>
          </div>
        )}
        {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault()
          void send(text)
        }}
        className="flex items-end gap-2 border-t border-border p-3"
      >
        <Textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              void send(text)
            }
          }}
          rows={3}
          maxLength={4000}
          placeholder={messages.length ? t("placeholderChange") : t("placeholderNew")}
          aria-label={t("title")}
          className="max-h-40 min-h-0 flex-1 resize-none text-sm"
        />
        <Button type="submit" size="icon" disabled={busy || !text.trim()} aria-label={t("send")}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4 rtl:-scale-x-100" />}
        </Button>
      </form>
    </aside>
  )
}
