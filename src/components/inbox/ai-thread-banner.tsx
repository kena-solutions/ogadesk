"use client";

import { useState, useEffect, useCallback } from "react";
import { Sparkles, Hand, Undo2, Loader2, AlertTriangle } from "lucide-react";
import { AI_SKIP_REASONS } from "@/lib/ai/skip-reason";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import { useAuth } from "@/hooks/use-auth";
import { fetchAiAccountStatus } from "@/lib/ai/account-status-cache";

const SKIP_REASONS = new Set<string>(AI_SKIP_REASONS);

interface AiThreadBannerProps {
  conversationId: string;
  /** `conversations.channel`: the banner shows only where the AI really answers. */
  channel?: string | null;
  /** `conversations.ai_autoreply_disabled` - bot paused on this thread. */
  disabled: boolean;
  /** `conversations.ai_handoff_summary` - note the bot left on handoff. */
  handoffSummary?: string | null;
  /** `conversations.ai_skip_reason` - why the AI did not answer the last message. */
  skipReason?: string | null;
  /** Current assignee; when a human owns the thread the bot won't run,
   *  so the "AI active" banner is suppressed. */
  assignedAgentId?: string | null;
  /** The acting agent - "Take over" assigns the thread to them. */
  currentUserId?: string | null;
  /** Called after a successful toggle so the parent can patch its local
   *  conversation state (the realtime UPDATE also arrives, but this keeps
   *  the banner instant). */
  onChange?: (patch: {
    ai_autoreply_disabled: boolean;
    assigned_agent_id?: string | null;
  }) => void;
}

/**
 * Inbox banner that surfaces + controls the AI auto-reply bot per
 * conversation:
 *   - bot active here → "AI is replying automatically" + [Take over]
 *   - bot paused here → the handoff note (if any) + [Resume AI]
 * Renders nothing when the account has no auto-reply configured, or when
 * the bot is active but a human already owns the thread (nothing to do).
 */
export function AiThreadBanner({
  conversationId,
  channel,
  disabled,
  handoffSummary,
  skipReason,
  assignedAgentId,
  currentUserId,
  onChange,
}: AiThreadBannerProps) {
  const t = useTranslations("Inbox.aiBanner");
  const { accountId } = useAuth();
  const [autoReplyOn, setAutoReplyOn] = useState<boolean | null>(null);
  const [channels, setChannels] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  // Optimistic local mirror of the pause flag so the banner flips
  // instantly on click; re-seeds whenever the thread (or its server
  // state via realtime) changes.
  const [paused, setPaused] = useState(disabled);
  useEffect(() => setPaused(disabled), [conversationId, disabled]);

  useEffect(() => {
    if (!accountId) return;
    let alive = true;
    fetchAiAccountStatus(accountId).then((s) => {
      if (!alive) return;
      setAutoReplyOn(s.autoReplyOn);
      setChannels(s.channels ?? null);
    });
    return () => {
      alive = false;
    };
  }, [accountId]);

  const toggle = useCallback(
    async (paused: boolean) => {
      setBusy(true);
      try {
        const res = await fetch(`/api/ai/autoreply/${conversationId}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          // "Take over" also assigns the thread to the acting agent.
          body: JSON.stringify({ paused, assign_to_me: paused }),
        });
        if (!res.ok) {
          const j = await res.json().catch(() => ({}));
          toast.error(j?.error ?? t("updateError"));
          return;
        }
        setPaused(paused);
        onChange?.({
          ai_autoreply_disabled: paused,
          // Take over assigns to the acting agent; resume releases only
          // the caller's own assignment. The realtime UPDATE reconciles
          // the exact value either way.
          ...(paused
            ? currentUserId
              ? { assigned_agent_id: currentUserId }
              : {}
            : { assigned_agent_id: null }),
        });
        toast.success(paused ? t("tookOver") : t("resumed"));
      } catch {
        toast.error(t("networkError"));
      } finally {
        setBusy(false);
      }
    },
    [conversationId, currentUserId, onChange, t],
  );

  // Account has no auto-reply → nothing to show. (Still loading → nothing.)
  if (!autoReplyOn) return null;
  // The AI does not answer on this channel (an email thread, say): promising replies would be wrong.
  if (channels && !channels.includes(channel ?? "whatsapp")) return null;

  // Paused here (a human took over, or the model handed off).
  if (paused) {
    return (
      <Banner tone="muted">
        <div className="min-w-0 flex-1">
          <p className="font-medium text-foreground">{t("pausedTitle")}</p>
          {handoffSummary && <HandoffNote summary={handoffSummary} />}
        </div>
        <BannerButton onClick={() => toggle(false)} busy={busy} icon={Undo2}>
          {t("resume")}
        </BannerButton>
      </Banner>
    );
  }

  // Active, but a human already owns it → the bot won't fire; no banner.
  if (assignedAgentId) return null;

  // Active, but the AI left the last message unanswered: say so and why, never "replying automatically".
  if (skipReason && SKIP_REASONS.has(skipReason)) {
    return (
      <Banner tone="warning">
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          <AlertTriangle className="h-3.5 w-3.5 flex-shrink-0 text-amber-500" />
          <span className="font-medium text-foreground">
            {t("skip.title", { reason: t(`skip.reason.${skipReason}`) })}
          </span>
        </div>
        <BannerButton onClick={() => toggle(true)} busy={busy} icon={Hand}>
          {t("takeOver")}
        </BannerButton>
      </Banner>
    );
  }

  // Active on this thread.
  return (
    <Banner tone="primary">
      <div className="flex min-w-0 flex-1 items-center gap-1.5">
        <Sparkles className="h-3.5 w-3.5 flex-shrink-0 text-primary" />
        <span className="truncate font-medium text-foreground">
          {t("activeText")}
        </span>
      </div>
      <BannerButton onClick={() => toggle(true)} busy={busy} icon={Hand}>
        {t("takeOver")}
      </BannerButton>
    </Banner>
  );
}

/** The handoff note: the headline, with the rest (what the customer said, what the AI said, knowledge) on demand. */
function HandoffNote({ summary }: { summary: string }) {
  const t = useTranslations("Inbox.aiBanner");
  const [open, setOpen] = useState(false);
  const [headline, ...details] = summary.split("\n");
  return (
    <div className="text-muted-foreground">
      <p className={cn(!open && "truncate")} title={summary}>
        {headline}
        {details.length > 0 && (
          <button type="button" onClick={() => setOpen((o) => !o)} className="ml-2 text-primary hover:underline">
            {open ? t("hideDetails") : t("showDetails")}
          </button>
        )}
      </p>
      {open && details.map((line, i) => <p key={i} className="mt-0.5">{line}</p>)}
    </div>
  );
}

function Banner({
  tone,
  children,
}: {
  tone: "primary" | "muted" | "warning";
  children: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        "flex items-center gap-3 border-b px-3 py-2 text-xs sm:px-4",
        tone === "primary" && "border-primary/20 bg-primary/5",
        tone === "muted" && "border-border bg-muted/40",
        tone === "warning" && "border-amber-500/30 bg-amber-500/10",
      )}
    >
      {children}
    </div>
  );
}

function BannerButton({
  onClick,
  busy,
  icon: Icon,
  children,
}: {
  onClick: () => void;
  busy: boolean;
  icon: typeof Hand;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={busy}
      className="inline-flex flex-shrink-0 items-center gap-1 rounded-md border border-border bg-card px-2.5 py-1 font-medium text-foreground transition-colors hover:bg-muted disabled:opacity-60"
    >
      {busy ? (
        <Loader2 className="h-3 w-3 animate-spin" />
      ) : (
        <Icon className="h-3 w-3" />
      )}
      {children}
    </button>
  );
}
