"use client";

// A customer's AI summary and the promises they made, in one small block. Used on the inbox contact panel and the
// Contacts detail sheet. The summary is refreshed by the auto-tag scan after the customer writes, or by the button here.

import { useCallback, useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { formatDistanceToNow, format } from "date-fns";
import { toast } from "sonner";
import { CalendarClock, Check, Loader2, RefreshCw, Sparkles, X } from "lucide-react";

import { getDateLocale } from "@/i18n/date-locale";
import { createClient } from "@/lib/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import { canSendMessages } from "@/lib/auth/roles";
import { isFeatureEnabled } from "@/lib/features/use-cases";
import { useAutoTagSetup } from "@/components/settings/auto-tag-settings";
import { cn } from "@/lib/utils";

interface Promise_ {
  id: string;
  what: string;
  due_at: string;
}

/** ISO instant -> value for <input type="datetime-local"> in the browser's zone. */
function toLocalInput(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function ContactSummary({
  contactId,
  /** Bump to reload (e.g. after a tag change in the parent). */
  refreshKey,
  className,
}: {
  contactId: string;
  refreshKey?: number;
  className?: string;
}) {
  const t = useTranslations("ContactSummary");
  const dateLocale = getDateLocale(useLocale());
  const { accountRole, useCases } = useAuth();
  const canAct = accountRole ? canSendMessages(accountRole) : false;
  const showSummary = isFeatureEnabled("action.contactSummary", useCases);
  const showPromises = isFeatureEnabled("action.customerPromises", useCases);
  const setup = useAutoTagSetup();

  const [summary, setSummary] = useState<string | null>(null);
  const [summaryAt, setSummaryAt] = useState<string | null>(null);
  const [promises, setPromises] = useState<Promise_[]>([]);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  // Taken when the list loads, so rendering stays pure.
  const [loadedAt, setLoadedAt] = useState(0);

  const load = useCallback(async () => {
    const supabase = createClient();
    const [{ data: c }, { data: p }] = await Promise.all([
      showSummary
        ? supabase.from("contacts").select("ai_summary, ai_summary_at").eq("id", contactId).maybeSingle()
        : Promise.resolve({ data: null }),
      showPromises
        ? supabase.from("customer_promises").select("id, what, due_at").eq("contact_id", contactId).eq("status", "open").order("due_at").limit(5)
        : Promise.resolve({ data: [] }),
    ]);
    const row = c as { ai_summary: string | null; ai_summary_at: string | null } | null;
    setSummary(row?.ai_summary ?? null);
    setSummaryAt(row?.ai_summary_at ?? null);
    setPromises((p ?? []) as Promise_[]);
    setLoadedAt(Date.now());
  }, [contactId, showSummary, showPromises]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load, refreshKey]);

  async function summarize() {
    setBusy(true);
    try {
      const res = await fetch(`/api/contacts/${contactId}/summary`, { method: "POST" });
      const j = (await res.json().catch(() => ({}))) as { status?: string; reason?: string | null; summary?: boolean; promises?: number };
      if (setup.show(j.reason)) return;
      if (!res.ok || j.status === "later") return void toast.error(t("failed"));
      if (j.reason === "nothing_to_read") return void toast.message(t("nothingToRead"));
      await load();
      if ((j.promises ?? 0) > 0) toast.success(t("found", { count: j.promises ?? 0 }));
    } catch {
      toast.error(t("failed"));
    } finally {
      setBusy(false);
    }
  }

  async function update(id: string, patch: { status?: "kept" | "dismissed"; due_at?: string; reminded_at?: null }) {
    const { error } = await createClient().from("customer_promises").update(patch).eq("id", id);
    if (error) return void toast.error(t("failed"));
    setEditing(null);
    await load();
  }

  if (!showSummary && !showPromises) return null;
  if (!showSummary && promises.length === 0) return null;
  // Read-only viewers only see what exists.
  if (!canAct && !summary && promises.length === 0) return null;

  return (
    <div className={cn("space-y-2", className)}>
      {showSummary && (
        <div>
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 px-1 text-xs font-medium uppercase tracking-wider text-muted-foreground">
              <Sparkles className="h-3 w-3" />
              {t("title")}
            </div>
            {canAct && summary && (
              <button
                type="button"
                onClick={() => void summarize()}
                disabled={busy}
                title={t("refresh")}
                aria-label={t("refresh")}
                className="cursor-pointer rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50"
              >
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
              </button>
            )}
          </div>
          {summary ? (
            <div className="mt-1.5 px-1">
              <p className="text-sm leading-relaxed text-foreground/90">{summary}</p>
              {summaryAt && (
                <p className="mt-1 text-[11px] text-muted-foreground">
                  {t("updated", { time: formatDistanceToNow(new Date(summaryAt), { addSuffix: true, locale: dateLocale }) })}
                </p>
              )}
            </div>
          ) : (
            canAct && (
              <button
                type="button"
                onClick={() => void summarize()}
                disabled={busy}
                className="mt-1.5 inline-flex cursor-pointer items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium text-primary hover:bg-primary/10 disabled:opacity-50"
              >
                {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Sparkles className="h-3 w-3" />}
                {t("summarize")}
              </button>
            )
          )}
        </div>
      )}

      {showPromises && promises.length > 0 && (
        <ul className="space-y-1 px-1">
          {promises.map((p) => {
            const overdue = new Date(p.due_at).getTime() < loadedAt;
            return (
              <li key={p.id} className="flex items-start gap-1.5 text-xs">
                <CalendarClock className={cn("mt-0.5 h-3.5 w-3.5 shrink-0", overdue ? "text-amber-400" : "text-muted-foreground")} aria-hidden />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-foreground/90" title={p.what}>{p.what}</p>
                  {editing === p.id ? (
                    <input
                      type="datetime-local"
                      autoFocus
                      defaultValue={toLocalInput(p.due_at)}
                      onBlur={(e) => {
                        if (!e.target.value) return setEditing(null);
                        const next = new Date(e.target.value);
                        if (Number.isNaN(next.getTime())) return setEditing(null);
                        void update(p.id, { due_at: next.toISOString(), reminded_at: null });
                      }}
                      className="mt-0.5 rounded border border-border bg-muted px-1 py-0.5 text-[11px]"
                    />
                  ) : (
                    <button
                      type="button"
                      disabled={!canAct}
                      onClick={() => setEditing(p.id)}
                      title={t("editDate")}
                      className={cn("text-[11px] hover:underline disabled:no-underline", overdue ? "text-amber-400" : "text-muted-foreground")}
                    >
                      {overdue ? `${t("overdue")} · ` : ""}
                      {t("due", { date: format(new Date(p.due_at), "PP p", { locale: dateLocale }) })}
                    </button>
                  )}
                </div>
                {canAct && (
                  <div className="flex shrink-0 items-center">
                    <button type="button" onClick={() => void update(p.id, { status: "kept" })} title={t("markKept")} aria-label={t("markKept")} className="cursor-pointer rounded p-1 text-muted-foreground hover:text-emerald-400">
                      <Check className="h-3.5 w-3.5" />
                    </button>
                    <button type="button" onClick={() => void update(p.id, { status: "dismissed" })} title={t("dismiss")} aria-label={t("dismiss")} className="cursor-pointer rounded p-1 text-muted-foreground hover:text-red-400">
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {setup.dialog}
    </div>
  );
}
