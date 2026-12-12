"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Sparkles } from "lucide-react";
import { useTranslations } from "next-intl";

import { createClient } from "@/lib/supabase/client";
import { useAuth } from "@/hooks/use-auth";
import { isFeatureEnabled } from "@/lib/features/use-cases";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { SegmentedControl } from "@/components/ui/segmented-control";

type Mode = "off" | "suggest" | "hybrid" | "auto";
const MODES: Mode[] = ["off", "suggest", "hybrid", "auto"];

/** One setting: how tags get added from conversations. Saves as soon as it changes. */
export function AutoTagSettings() {
  const t = useTranslations("Settings.autoTag");
  const { accountId, canEditSettings, useCases } = useAuth();
  const [mode, setMode] = useState<Mode | null>(null);
  const [allowNew, setAllowNew] = useState(false);

  useEffect(() => {
    if (!accountId) return;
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
  }, [accountId]);

  if (!isFeatureEnabled("card.autoTagging", useCases) || mode === null) return null;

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
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-foreground">
          <Sparkles className="size-4 text-primary" />
          {t("title")}
        </CardTitle>
        <CardDescription className="text-muted-foreground">{t("description")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <SegmentedControl
          aria-label={t("title")}
          value={mode}
          onChange={changeMode}
          disabled={!canEditSettings}
          options={MODES.map((m) => ({ value: m, label: t(`modes.${m}`) }))}
        />
        <p className="text-sm text-muted-foreground">{t(`modeHelp.${mode}`)}</p>
        {mode !== "off" && (
          <div className="flex items-start gap-2">
            <Checkbox id="auto-tag-new" checked={allowNew} onCheckedChange={(v) => changeAllowNew(v === true)} disabled={!canEditSettings} />
            <Label htmlFor="auto-tag-new" className="text-sm font-normal leading-snug text-muted-foreground">
              {t("allowNew")}
            </Label>
          </div>
        )}
        <p className="text-xs text-muted-foreground">
          {canEditSettings ? t("free") : `${t("free")} ${t("adminOnly")}`}
        </p>
      </CardContent>
    </Card>
  );
}
