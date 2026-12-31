"use client";

import { use, useCallback, useEffect, useMemo, useReducer, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Loader2, Monitor, Settings2, Share2, Smartphone } from "lucide-react";

import { PreviewFrame } from "@/components/forms/preview-frame";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { editorReducer, initialState, isDirty } from "@/components/forms/editor-state";
import { FieldList } from "@/components/forms/field-list";
import { buildPreviewConfig } from "@/components/forms/preview-config";
import { useBrand } from "@/components/brand/use-brand";
import { brandAccent } from "@/lib/brand/apply";
import { Results } from "@/components/forms/results";
import { SettingsSheet } from "@/components/forms/settings-sheet";
import { DesignPanel } from "@/components/forms/design-panel";
import { DomainPanel } from "@/components/forms/domain-panel";
import { useFeatureGate } from "@/hooks/use-feature-gate";
import { ShareDialog } from "@/components/forms/share-dialog";
import { previewEditAction } from "@/lib/forms/preview-edit";
import type { VerifyAvailability } from "@/lib/forms/verify";
import { SupportEditor } from "@/components/forms/support-editor";
import { useFormEditorData } from "@/components/forms/use-form-data";
import { useAuth } from "@/hooks/use-auth";
import { useCan } from "@/hooks/use-can";
import { createClient } from "@/lib/supabase/client";
import { parseFormFields, parseFormSettings, type FormKind } from "@/lib/forms/types";
import { HeaderBack } from '@/components/layout/header-back';

interface FormMeta {
  id: string;
  public_id: string;
  kind: FormKind;
}

/** Half-typed FAQ rows (no question or answer yet) are not saved. */
function withoutBlankFaqs<T extends { chat?: { faqs?: { question: string; answer: string }[] } }>(settings: T): T {
  const faqs = settings.chat?.faqs;
  if (!faqs) return settings;
  return { ...settings, chat: { ...settings.chat, faqs: faqs.filter((f) => f.question.trim() && f.answer.trim()) } };
}

export default function FormEditorPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const t = useTranslations("Forms.editor");
  const router = useRouter();
  const { accountId } = useAuth();
  const canEdit = useCan("manage-forms");
  const featureOn = useFeatureGate();
  const data = useFormEditorData(accountId);
  const [state, dispatch] = useReducer(editorReducer, undefined, initialState);
  const [meta, setMeta] = useState<FormMeta | null>(null);
  const [tab, setTab] = useState<"edit" | "design" | "results" | "domain">("edit");
  const [saving, setSaving] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [device, setDevice] = useState<"desktop" | "mobile">("desktop");
  const [advanced, setAdvanced] = useState(false);
  const [branded, setBranded] = useState(true);
  const [verifyAvail, setVerifyAvail] = useState<VerifyAvailability | null>(null);
  const [usageTick, setUsageTick] = useState(0);
  const [playTick, setPlayTick] = useState(0);
  const searchParams = useSearchParams();

  // Plan features, and whether the workspace shows the OgaDesk badge.
  useEffect(() => {
    void fetch("/api/forms/usage")
      .then((r) => (r.ok ? r.json() : null))
      .then((u: { advanced?: boolean; branded?: boolean; verify?: VerifyAvailability } | null) => {
        setAdvanced(!!u?.advanced);
        setBranded(u?.branded !== false);
        setVerifyAvail(u?.verify ?? null);
      })
      .catch(() => undefined);
  }, [usageTick]);

  // ?settings=1 (from the list's row menu) opens the Settings sheet once.
  useEffect(() => {
    if (searchParams.get("settings") === "1") {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setSettingsOpen(true);
      router.replace(`/forms/${id}`);
    }
  }, [searchParams, router, id]);

  useEffect(() => {
    void (async () => {
      const { data: row } = await createClient()
        .from("forms")
        .select("id, public_id, kind, name, status, fields, settings")
        .eq("id", id)
        .maybeSingle();
      if (!row) return router.replace("/forms");
      setMeta({ id: row.id, public_id: row.public_id, kind: row.kind });
      dispatch({
        type: "load",
        name: row.name,
        status: row.status,
        fields: parseFormFields(row.fields),
        settings: parseFormSettings(row.settings),
      });
    })();
  }, [id, router]);

  const save = useCallback(
    async (override?: { status?: "draft" | "active" | "paused" }): Promise<boolean> => {
      setSaving(true);
      const res = await fetch(`/api/forms/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: state.name, status: override?.status ?? state.status, fields: state.fields, settings: withoutBlankFaqs(state.settings) }),
      });
      setSaving(false);
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        toast.error(json.error ?? t("saveFailed"));
        return false;
      }
      dispatch({ type: "markSaved" });
      return true;
    },
    [id, state.name, state.status, state.fields, state.settings, t],
  );

  const brandColor = brandAccent(useBrand());
  const config = useMemo(
    () => (meta ? buildPreviewConfig(meta.public_id, meta.kind, state.name, state.fields, state.settings, data, branded, brandColor) : null),
    [meta, state.name, state.fields, state.settings, data, branded, brandColor],
  );

  if (!meta || !config) {
    return (
      <div className="flex h-64 items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-primary" />
      </div>
    );
  }

  const dirty = isDirty(state);
  const active = state.status === "active";
  const isSupport = meta.kind === "support";

  async function togglePublish(on: boolean) {
    const next = on ? "active" : "paused";
    dispatch({ type: "status", status: next });
    if (!(await save({ status: next }))) dispatch({ type: "status", status: state.status });
    else if (on) setShareOpen(true);
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <HeaderBack href="/forms" label={t("back")} />
        <Input value={state.name} disabled={!canEdit} onChange={(e) => dispatch({ type: "name", name: e.target.value })} className="h-9 max-w-xs font-medium" maxLength={120} aria-label={t("name")} />
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2 text-sm">
            <Switch checked={active} disabled={!canEdit || saving} onCheckedChange={(on) => void togglePublish(on)} />
            {active ? t("published") : t("publish")}
          </label>
          <Button variant="outline" size="sm" onClick={() => setShareOpen(true)} disabled={!active && state.status === "draft"}>
            <Share2 className="size-4" />
            {t("share")}
          </Button>
          <Button variant="outline" size="sm" onClick={() => setSettingsOpen(true)}>
            <Settings2 className="size-4" />
            {t("settings")}
          </Button>
          <Button size="sm" disabled={!canEdit || !dirty || saving} onClick={() => void save().then((ok) => ok && toast.success(t("saved")))}>
            {saving ? <Loader2 className="size-4 animate-spin" /> : null}
            {dirty ? t("save") : t("saved")}
          </Button>
        </div>
      </div>

      {/* Tabs and the preview's device switch share a row. */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Tabs value={tab} onValueChange={(v) => setTab(v as "edit" | "design" | "results" | "domain")}>
          <TabsList>
            <TabsTrigger value="edit">{isSupport ? t("tabEdit") : t("tabForm")}</TabsTrigger>
            {!isSupport && <TabsTrigger value="design">{t("tabDesign")}</TabsTrigger>}
            <TabsTrigger value="results">{t("tabResults")}</TabsTrigger>
            {!isSupport && featureOn("settings.domains") && <TabsTrigger value="domain">{t("tabDomain")}</TabsTrigger>}
          </TabsList>
        </Tabs>
        {!isSupport && (tab === "edit" || tab === "design") && (
          <div className="ml-auto flex gap-1">
            {(["desktop", "mobile"] as const).map((d) => {
              const Icon = d === "desktop" ? Monitor : Smartphone;
              return (
                <Button key={d} size="icon-sm" variant={device === d ? "default" : "outline"} onClick={() => setDevice(d)} aria-label={t(d)} aria-pressed={device === d} title={t(d)}>
                  <Icon className="size-4" />
                </Button>
              );
            })}
          </div>
        )}
      </div>

      {tab === "domain" ? (
        <DomainPanel formId={meta.id} publicId={meta.public_id} formName={state.name} published={active} botCheck={!!state.settings.rules?.turnstile} canEdit={canEdit} />
      ) : tab === "results" ? (
        <Results formId={meta.id} fields={state.fields} links={state.settings.shareLinks ?? []} qualification={state.settings.qualification} />
      ) : (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <div>
            {isSupport ? (
              <SupportEditor fields={state.fields} settings={state.settings} canEdit={canEdit} dispatch={dispatch} onPlaySound={() => setPlayTick((n) => n + 1)} pipelines={data.pipelines} />
            ) : tab === "design" ? (
              <div className="space-y-4">
                <DesignPanel kind={meta.kind} settings={state.settings} canEdit={canEdit} patch={(p) => dispatch({ type: "settings", patch: p })} />
              </div>
            ) : null}
            {!isSupport && tab !== "design" && (
              <FieldList fields={state.fields} data={data} qualifyOn={state.settings.qualification.enabled} canEdit={canEdit} dispatch={dispatch} language={state.settings.language} country={state.settings.defaultCountry} showExamples={state.settings.placeholders !== false} />
            )}
          </div>
          <div>
            <PreviewFrame kind={meta.kind} publicId={meta.public_id} config={config} device={device} playTick={playTick} onEdit={canEdit ? (edit) => dispatch(previewEditAction(edit)) : undefined} />
            <p className="mt-2 text-center text-xs text-muted-foreground">{isSupport ? t("previewHintSupport") : t("previewHint")}</p>
          </div>
        </div>
      )}

      <ShareDialog
        open={shareOpen}
        onOpenChange={setShareOpen}
        kind={meta.kind}
        publicId={meta.public_id}
        published={active}
        onEditAddress={featureOn("settings.domains") ? () => { setShareOpen(false); setTab("domain"); } : undefined}
        settings={state.settings}
        patch={(p) => dispatch({ type: "settings", patch: p })}
        canEdit={canEdit}
        dirty={dirty}
        saving={saving}
        onSave={() => void save().then((ok) => ok && toast.success(t("saved")))}
      />
      <SettingsSheet
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        kind={meta.kind}
        formName={state.name}
        settings={state.settings}
        data={data}
        canEdit={canEdit}
        advanced={advanced}
        verifyAvailability={verifyAvail}
        hasRequiredEmail={state.fields.some((f) => f.kind === "email" && f.required === true)}
        onVerifyTemplateCreated={() => setUsageTick((n) => n + 1)}
        liveChat={meta.kind === 'support' && state.settings.widget?.mode === 'live_chat'}
        fields={state.fields}
        patch={(p) => dispatch({ type: "settings", patch: p })}
      />
    </div>
  );
}
