"use client";

// Inbox: tags the AI suggests for this chat. They show as dashed "+ Tag" chips next to the contact's real tags: one click
// adds the tag, the small × dismisses it. Nothing renders when there is nothing to suggest.

import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Plus, X } from "lucide-react";

import { useAutoTagSetup } from "@/components/settings/auto-tag-settings";

export interface TagSuggestion {
  id: string;
  tag_id: string | null;
  name: string;
  color: string | null;
  reason: string;
  status: "pending" | "auto_applied";
  is_new: boolean;
}

const MAX_CHIPS = 3;

/** Loads the chat's suggestions (and which tags were added automatically); `enabled` false does nothing. */
export function useTagSuggestions(conversationId: string | null | undefined, enabled: boolean, onChanged?: () => void) {
  const t = useTranslations("Inbox.tagSuggestions");
  const [items, setItems] = useState<TagSuggestion[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const setup = useAutoTagSetup();

  const load = useCallback(async () => {
    if (!conversationId || !enabled) return setItems([]);
    try {
      const res = await fetch(`/api/conversations/${conversationId}/tag-suggestions`, { cache: "no-store" });
      const j = (await res.json().catch(() => ({}))) as { suggestions?: TagSuggestion[] };
      setItems(res.ok ? (j.suggestions ?? []) : []);
    } catch {
      setItems([]);
    }
  }, [conversationId, enabled]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
    if (!conversationId || !enabled) return;
    // The cron looks at a chat a few minutes after the customer writes; pick the result up without a reload.
    const timer = window.setInterval(() => void load(), 60_000);
    return () => window.clearInterval(timer);
  }, [load, conversationId, enabled]);

  const decide = useCallback(async (item: TagSuggestion, action: "accept" | "dismiss") => {
    setBusy(item.id);
    try {
      const res = await fetch(`/api/tag-suggestions/${item.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      if (!res.ok) throw new Error();
      setItems((cur) => cur.filter((x) => x.id !== item.id));
      if (action === "accept") onChanged?.();
    } catch {
      toast.error(t("failed"));
    } finally {
      setBusy(null);
    }
  }, [onChanged, t]);

  /** "Suggest tags" in the tag menu: look at the chat now. */
  const scan = useCallback(async () => {
    if (!conversationId) return;
    const loading = toast.loading(t("looking"));
    try {
      const res = await fetch(`/api/conversations/${conversationId}/tag-suggestions/scan`, { method: "POST" });
      const j = (await res.json().catch(() => ({}))) as { status?: string; reason?: string | null; applied?: number; suggested?: number };
      toast.dismiss(loading);
      // No AI in the plan, no credits, or auto-tagging off: say so in the settings box instead of "nothing new".
      if (setup.show(j.reason)) return;
      if (j.status === "no_credits") return void toast.error(t("noCredits"));
      if (!res.ok || j.status === "later") return void toast.error(t("failed"));
      await load();
      if ((j.applied ?? 0) + (j.suggested ?? 0) === 0) toast.message(t("nothingNew"));
      else if ((j.applied ?? 0) > 0) onChanged?.();
    } catch {
      toast.dismiss(loading);
      toast.error(t("failed"));
    }
  }, [conversationId, load, onChanged, t, setup]);

  return { items, busy, decide, scan, setupDialog: setup.dialog };
}

export function TagSuggestionChips({
  items,
  busy,
  decide,
  canManage,
}: {
  items: TagSuggestion[];
  busy: string | null;
  decide: (item: TagSuggestion, action: "accept" | "dismiss") => void;
  canManage: boolean;
}) {
  const t = useTranslations("Inbox.tagSuggestions");
  const pending = items.filter((i) => i.status === "pending").slice(0, MAX_CHIPS);
  if (!canManage || pending.length === 0) return null;
  return (
    <>
      {pending.map((item) => (
        <span
          key={item.id}
          title={item.reason || undefined}
          className="inline-flex items-center gap-0.5 rounded-full border border-dashed border-primary/50 text-[10px] font-medium text-primary"
        >
          <button
            type="button"
            onClick={() => decide(item, "accept")}
            disabled={busy === item.id}
            aria-label={t("add", { tag: item.name })}
            className="inline-flex cursor-pointer items-center gap-0.5 rounded-full py-0.5 pl-1.5 pr-0.5 hover:bg-primary/10 disabled:opacity-50"
          >
            <Plus className="h-3 w-3" />
            {item.name}
          </button>
          <button
            type="button"
            onClick={() => decide(item, "dismiss")}
            disabled={busy === item.id}
            aria-label={t("dismiss", { tag: item.name })}
            title={t("dismiss", { tag: item.name })}
            className="mr-1 cursor-pointer rounded-full opacity-60 hover:opacity-100 disabled:opacity-40"
          >
            <X className="h-3 w-3" />
          </button>
        </span>
      ))}
    </>
  );
}
