"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { useTranslations } from "next-intl";

import { createClient } from "@/lib/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import { isFeatureEnabled } from "@/lib/features/use-cases";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { SegmentedControl } from "@/components/ui/segmented-control";

type Mode = "off" | "suggest" | "hybrid" | "auto";
const MODES: Mode[] = ["off", "suggest", "hybrid", "auto"];

/** Whether the workspace gets the auto-tagging controls at all (admins on non-developer workspaces). */
export function useCanSetAutoTagging() {
  const { canEditSettings, useCases } = useAuth();
  return canEditSettings && isFeatureEnabled("card.autoTagging", useCases);
}

export type SetupReason = "no_ai_plan" | "no_credits" | "off";
const SETUP_REASONS: string[] = ["no_ai_plan", "no_credits", "off"];

/**
 * When an AI action cannot run (no AI in the plan, no credits, auto-tagging off), say so where the person is:
 * admins get the settings box with the reason on top; everyone else gets a short message.
 */
export function useAutoTagSetup() {
  const t = useTranslations("Settings.autoTag");
  const canSet = useCanSetAutoTagging();
  const [reason, setReason] = useState<SetupReason | null>(null);
  /** True when `reason` was one of the setup reasons (and has been shown). */
  const show = useCallback(
    (r: string | null | undefined): boolean => {
      if (!r || !SETUP_REASONS.includes(r)) return false;
      if (canSet) setReason(r as SetupReason);
      else toast.error(t(r === "no_ai_plan" ? "noAiPlan" : r === "no_credits" ? "noCredits" : "turnedOff"));
      return true;
    },
    [canSet, t],
  );
  const dialog: ReactNode = canSet ? (
    <AutoTagDialog open={reason !== null} onOpenChange={(o) => !o && setReason(null)} notice={reason} />
  ) : null;
  return { show, dialog };
}

/** Compact auto-tagging settings, opened from the settings icon in the Tags menus. Saves on change. */
export function AutoTagDialog({
  open,
  onOpenChange,
  notice = null,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Why AI could not run; shown on top of the settings. */
  notice?: SetupReason | null;
}) {
  const t = useTranslations("Settings.autoTag");
  const { accountId } = useAuth();
  const [mode, setMode] = useState<Mode | null>(null);
  const [allowNew, setAllowNew] = useState(false);

  useEffect(() => {
    if (!open || !accountId) return;
    let cancelled = false;
    createClient()
      .from("accounts")
      .select("auto_tag_mode, auto_tag_allow_new")
      .eq("id", accountId)
      .maybeSingle()
      .then(({ data }) => {
        if (cancelled || !data) return;
        setMode(data.auto_tag_mode as Mode);
        setAllowNew(Boolean(data.auto_tag_allow_new));
      });
    return () => {
      cancelled = true;
    };
  }, [open, accountId]);

  async function save(patch: { auto_tag_mode?: Mode; auto_tag_allow_new?: boolean }, undo: () => void) {
    const { error } = await createClient().from("accounts").update(patch).eq("id", accountId!);
    if (error) {
      undo();
      toast.error(t("saveFailed"));
      return;
    }
    toast.success(t("saved"));
  }

  const changeMode = (next: Mode) => {
    const prev = mode;
    setMode(next);
    void save({ auto_tag_mode: next }, () => setMode(prev));
  };
  const changeAllowNew = (next: boolean) => {
    const prev = allowNew;
    setAllowNew(next);
    void save({ auto_tag_allow_new: next }, () => setAllowNew(prev));
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-sm gap-3 p-4">
        <DialogHeader>
          <DialogTitle className="text-base">{t("title")}</DialogTitle>
        </DialogHeader>
        {notice && (
          <div className="rounded-md border border-amber-500/30 bg-amber-500/10 p-2.5 text-xs text-amber-200">
            <p>{t(notice === "no_ai_plan" ? "noAiPlan" : notice === "no_credits" ? "noCredits" : "turnedOff")}</p>
            {notice !== "off" && (
              <Link href="/settings?tab=billing" className="mt-1 inline-block font-medium text-primary hover:underline">
                {t("billing")}
              </Link>
            )}
          </div>
        )}
        {mode !== null && (
          <div className="space-y-2.5">
            <SegmentedControl aria-label={t("title")} value={mode} onChange={changeMode} options={MODES.map((m) => ({ value: m, label: t(`modes.${m}`) }))} />
            <p className="text-xs text-muted-foreground">{t(`modeHelp.${mode}`)}</p>
            {mode !== "off" && (
              <div className="flex items-center gap-2">
                <Checkbox id="auto-tag-new" checked={allowNew} onCheckedChange={(v) => changeAllowNew(v === true)} />
                <Label htmlFor="auto-tag-new" className="text-xs font-normal text-muted-foreground">
                  {t("allowNew")}
                </Label>
              </div>
            )}
            <p className="text-[11px] text-muted-foreground/80">{t("free")}</p>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
