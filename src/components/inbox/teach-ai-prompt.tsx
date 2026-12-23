"use client";

// Inbox: after the AI handed a chat over and a teammate answered it, offer to teach the AI that answer. Review & save
// opens the usual Q&A dialog with the answer filled in (edit freely); nothing reaches the knowledge until it is saved.
// Shows nothing when there is nothing to teach.

import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { GraduationCap, Loader2 } from "lucide-react";

import { AddSourceDialog } from "@/components/agents/add-source-dialog";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/use-auth";
import { isFeatureEnabled } from "@/lib/features/use-cases";

const SKIPS_THAT_END_IT = ["too_short", "personal", "specific"];

export function TeachAiPrompt({ conversationId }: { conversationId: string }) {
  const t = useTranslations("Inbox.teachAi");
  const { useCases } = useAuth();
  const enabled = isFeatureEnabled("nav.aiAgents", useCases);
  const [available, setAvailable] = useState(false);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<{ question: string; answer: string } | null>(null);
  const url = `/api/ai/conversations/${conversationId}/teach`;

  const load = useCallback(async () => {
    if (!enabled) return setAvailable(false);
    try {
      const res = await fetch(url, { cache: "no-store" });
      const j = (await res.json().catch(() => ({}))) as { available?: boolean };
      setAvailable(res.ok && j.available === true);
    } catch {
      setAvailable(false);
    }
  }, [url, enabled]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
    if (!enabled) return;
    // A teammate's reply makes it appear without a reload.
    const timer = window.setInterval(() => void load(), 60_000);
    return () => window.clearInterval(timer);
  }, [load, enabled]);

  const record = (action: "accept" | "dismiss") =>
    fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action }) }).catch(() => undefined);

  const review = async () => {
    setBusy(true);
    try {
      const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "extract" }) });
      const j = (await res.json().catch(() => ({}))) as { question?: string; answer?: string; skip?: string };
      if (!res.ok) return void toast.error(t("failed"));
      if (j.answer && j.question) return setDraft({ question: j.question, answer: j.answer });
      toast.message(t((j.skip ?? "failed") as "failed"));
      if (j.skip && SKIPS_THAT_END_IT.includes(j.skip)) {
        await record("dismiss");
        setAvailable(false);
      }
    } catch {
      toast.error(t("failed"));
    } finally {
      setBusy(false);
    }
  };

  if (!available && !draft) return null;
  return (
    <>
      {available && (
        <div className="flex flex-wrap items-center gap-2 border-t border-primary/20 bg-primary/10 px-4 py-2">
          <GraduationCap className="h-4 w-4 shrink-0 text-primary" />
          <p className="min-w-0 flex-1 text-sm text-foreground">{t("prompt")}</p>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => { setAvailable(false); void record("dismiss"); }}>
            {t("later")}
          </Button>
          <Button size="sm" disabled={busy} onClick={() => void review()}>
            {busy && <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />}
            {busy ? t("working") : t("review")}
          </Button>
        </div>
      )}
      <AddSourceDialog
        open={draft !== null}
        onOpenChange={(o) => !o && setDraft(null)}
        initialQuestion={draft?.question}
        initialAnswer={draft?.answer}
        onCreated={() => {
          setDraft(null);
          setAvailable(false);
          void record("accept");
        }}
      />
    </>
  );
}
