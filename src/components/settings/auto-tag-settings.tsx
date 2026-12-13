"use client";

import { useEffect, useState } from "react";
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

/** Compact auto-tagging settings, opened from the settings icon in the contacts Tags menu. Saves on change. */
export function AutoTagDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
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
