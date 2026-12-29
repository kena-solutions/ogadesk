"use client";

import { useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import type { Contact, CustomField, MessageTemplate, Tag } from "@/types";
import { useAuth } from "@/hooks/use-auth";
import { VariableMappingCard } from "@/components/broadcasts/variable-mapping-card";
import { loadResolveData, type ResolveData, type VariableMapping } from "@/lib/broadcasts/params";
import { blankValue, EMPTY_BLANK } from "@/lib/broadcasts/template-blanks";
import { isFeatureEnabled } from "@/lib/features/use-cases";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import {
  ArrowLeft,
  ChevronRight,
  LayoutTemplate,
  Loader2,
} from "lucide-react";
import {
  extractTemplateVariables,
  extractVariableIndices,
} from "@/lib/whatsapp/template-validators";
import { useTranslations } from "next-intl";

export interface TemplateSendValues {
  body: string[];
  headerText?: string;
  buttonParams?: Record<number, string>;
}

interface TemplatePickerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSelect: (template: MessageTemplate, values: TemplateSendValues) => void;
  /** Who it goes to: their details can fill the blanks. */
  contact?: Contact | null;
}

function renderBodyPreview(body: string, params: string[]): string {
  const keys = extractTemplateVariables(body);
  return body.replace(/\{\{([A-Za-z0-9_]+)\}\}/g, (match, key: string) => {
    const value = params[keys.indexOf(key)];
    return value && value.trim().length > 0 ? value : match;
  });
}

interface UrlButtonSlot {
  index: number;
  text: string;
  url: string;
}

/**
 * Templates may need values for: body variables, a text-header
 * variable, and per-URL-button suffixes. Collect them all so the
 * send-message path doesn't 400 on missing parameters.
 */
function collectVariableSlots(template: MessageTemplate): {
  bodyVars: string[];
  headerVar: string | null;
  urlButtonSlots: UrlButtonSlot[];
} {
  // Positional ({{1}}) or named ({{customer_name}}) - see
  // extractTemplateVariables. Missing a named variable here means the
  // send goes out with no parameters and Meta rejects it (#132000).
  const bodyVars = extractTemplateVariables(template.body_text);
  const headerVar =
    template.header_type === "text" && template.header_content
      ? (extractTemplateVariables(template.header_content)[0] ?? null)
      : null;
  const urlButtonSlots: UrlButtonSlot[] = [];
  (template.buttons ?? []).forEach((b, i) => {
    if (b.type === "URL" && extractVariableIndices(b.url).length > 0) {
      urlButtonSlots.push({ index: i, text: b.text, url: b.url });
    }
  });
  return { bodyVars, headerVar, urlButtonSlots };
}

export function TemplatePicker({
  open,
  onOpenChange,
  onSelect,
  contact,
}: TemplatePickerProps) {
  const t = useTranslations("Inbox.templatePicker");

  const [templates, setTemplates] = useState<MessageTemplate[]>([]);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<MessageTemplate | null>(null);
  // One choice per blank; see lib/broadcasts/template-blanks.
  const [blanks, setBlanks] = useState<Record<string, VariableMapping>>({});
  const [resolveData, setResolveData] = useState<ResolveData | null>(null);
  const [customFields, setCustomFields] = useState<CustomField[]>([]);
  const [tags, setTags] = useState<Tag[]>([]);
  const [loadingFields, setLoadingFields] = useState(false);
  const { accountId, useCases, channels } = useAuth();
  const fieldPicker =
    !!contact && isFeatureEnabled("action.templateFieldPicker", useCases, channels);
  const smart = isFeatureEnabled("action.smartVariables", useCases, channels);
  const contactId = contact?.id;
  const language = selected?.language ?? "en_US";

  // What the choices are made from, once a template with blanks is open.
  useEffect(() => {
    if (!open || !selected || !fieldPicker || !accountId || !contactId) return;
    let cancelled = false;
    (async () => {
      setLoadingFields(true);
      const db = createClient();
      const [fields, allTags, data] = await Promise.all([
        db.from("custom_fields").select("*").order("field_name"),
        db.from("tags").select("*").order("name"),
        loadResolveData(db, { accountId, contactIds: [contactId], language }).catch(
          (err) => {
            console.error("Failed to load contact details:", err);
            return null;
          },
        ),
      ]);
      if (cancelled) return;
      setCustomFields((fields.data as CustomField[]) ?? []);
      setTags((allTags.data as Tag[]) ?? []);
      setResolveData(data);
      setLoadingFields(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [open, selected, fieldPicker, accountId, contactId, language]);

  useEffect(() => {
    if (!open) return;

    let cancelled = false;
    (async () => {
      setLoading(true);
      const supabase = createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();

      if (!user) {
        if (!cancelled) {
          setTemplates([]);
          setLoading(false);
        }
        return;
      }

      // Scope by RLS (message_templates_select → is_account_member), NOT by
      // user_id. Templates are account-owned, so filtering on the caller's
      // user_id hid templates that a teammate created - leaving them unable
      // to send approved templates in a shared account.
      const { data, error } = await supabase
        .from("message_templates")
        .select("*")
        .eq("status", "APPROVED")
        .order("created_at", { ascending: false });

      if (cancelled) return;
      if (error) {
        console.error("Failed to fetch templates:", error);
        setTemplates([]);
      } else {
        setTemplates((data as MessageTemplate[]) ?? []);
      }
      setLoading(false);
    })();

    return () => {
      cancelled = true;
    };
  }, [open]);

  function resetSelection() {
    setSelected(null);
    setBlanks({});
    setResolveData(null);
  }

  function handleOpenChange(next: boolean) {
    if (!next) resetSelection();
    onOpenChange(next);
  }

  function pickTemplate(template: MessageTemplate) {
    const slots = collectVariableSlots(template);
    const noInputsNeeded =
      slots.bodyVars.length === 0 &&
      slots.headerVar === null &&
      slots.urlButtonSlots.length === 0;
    if (noInputsNeeded) {
      onSelect(template, { body: [] });
      handleOpenChange(false);
      return;
    }
    setSelected(template);
    setBlanks({});
    setResolveData(null);
  }

  const slots = useMemo(
    () => (selected ? collectVariableSlots(selected) : null),
    [selected],
  );
  const valueOf = (key: string) => blankValue(blanks[key], contact, resolveData);
  const params = (slots?.bodyVars ?? []).map((v) => valueOf(`body:${v}`));
  const canConfirm =
    !!selected &&
    !!slots &&
    params.every(Boolean) &&
    (slots.headerVar === null || !!valueOf("header")) &&
    slots.urlButtonSlots.every((s) => !!valueOf(`button:${s.index}`));

  function confirm() {
    if (!selected || !slots || !canConfirm) return;
    const values: TemplateSendValues = { body: params };
    if (slots.headerVar !== null) values.headerText = valueOf("header");
    if (slots.urlButtonSlots.length > 0) {
      values.buttonParams = Object.fromEntries(
        slots.urlButtonSlots.map((s) => [s.index, valueOf(`button:${s.index}`)]),
      );
    }
    onSelect(selected, values);
    handleOpenChange(false);
  }

  /** One blank: the full picker, or a plain box where the workspace does not have it. */
  function renderBlank(key: string, label: string, placeholder: string) {
    const mapping = blanks[key] ?? EMPTY_BLANK;
    const set = (next: VariableMapping) =>
      setBlanks((prev) => ({ ...prev, [key]: next }));
    if (!fieldPicker) {
      return (
        <div className="space-y-1">
          <Label className="text-xs text-popover-foreground">{label}</Label>
          <Input
            value={mapping.type === "static" ? mapping.value : ""}
            onChange={(e) => set({ type: "static", value: e.target.value })}
            placeholder={placeholder}
            className="border-border bg-muted text-foreground placeholder:text-muted-foreground"
          />
        </div>
      );
    }
    const nothingThere =
      mapping.type !== "static" &&
      !!mapping.value &&
      !!resolveData &&
      !valueOf(key);
    return (
      <div className="space-y-1">
        <VariableMappingCard
          placeholder={label}
          mapping={mapping}
          onChange={set}
          language={language}
          customFields={customFields}
          loadingFields={loadingFields}
          tags={tags}
          smart={smart}
        />
        {nothingThere && (
          <p className="text-xs text-amber-700 dark:text-amber-300">
            {t("emptyForContact")}
          </p>
        )}
      </div>
    );
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="border-border bg-popover sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-popover-foreground">
            <LayoutTemplate className="h-4 w-4 text-primary" />
            {selected ? selected.name : t("sendTemplate")}
          </DialogTitle>
          <DialogDescription className="text-muted-foreground">
            {selected
              ? t("fillPlaceholders")
              : t("pickTemplate")}
          </DialogDescription>
        </DialogHeader>

        {!selected ? (
          <div className="max-h-[60vh] space-y-2 overflow-y-auto">
            {loading ? (
              <div className="flex items-center justify-center py-8">
                <Loader2 className="h-5 w-5 animate-spin text-primary" />
              </div>
            ) : templates.length === 0 ? (
              <div className="rounded-md border border-border bg-background/50 p-6 text-center">
                <p className="text-sm text-popover-foreground">{t("noApprovedTemplates")}</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {t("noApprovedTemplatesHint")}
                </p>
              </div>
            ) : (
              templates.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => pickTemplate(t)}
                  className="w-full rounded-md border border-border bg-background/50 p-3 text-left transition-colors hover:border-primary/40 hover:bg-popover"
                >
                  <div className="flex items-start gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="truncate text-sm font-medium text-popover-foreground">
                          {t.name}
                        </p>
                        <Badge className="border border-primary/30 bg-primary/20 text-[10px] text-primary">
                          {t.category}
                        </Badge>
                        {t.language && (
                          <span className="text-[10px] uppercase text-muted-foreground">
                            {t.language}
                          </span>
                        )}
                      </div>
                      <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">
                        {t.body_text}
                      </p>
                    </div>
                    <ChevronRight className="h-4 w-4 flex-shrink-0 text-muted-foreground" />
                  </div>
                </button>
              ))
            )}
          </div>
        ) : (
          <div className="max-h-[60vh] space-y-3 overflow-y-auto">
            <div className="rounded-md border border-border bg-background/50 p-3">
              <p className="mb-1 text-xs text-muted-foreground">{t("preview")}</p>
              <p className="whitespace-pre-wrap text-sm text-popover-foreground">
                {renderBodyPreview(selected.body_text, params)}
              </p>
              {selected.footer_text && (
                <p className="mt-2 text-xs italic text-muted-foreground">
                  {selected.footer_text}
                </p>
              )}
            </div>
            {slots?.headerVar && (
              renderBlank(
                "header",
                t("headerVarLabel", { var: `{{${slots.headerVar}}}` }),
                t("headerValuePlaceholder"),
              )
            )}
            {slots?.bodyVars.map((v) => (
              <div key={v}>
                {renderBlank(
                  `body:${v}`,
                  t("bodyVarLabel", { var: `{{${v}}}` }),
                  t("bodyValuePlaceholder", { val: `{{${v}}}` }),
                )}
              </div>
            ))}
            {slots?.urlButtonSlots.map((slot) => (
              <div key={slot.index} className="space-y-1">
                {renderBlank(
                  `button:${slot.index}`,
                  t("urlButtonVarLabel", { text: slot.text, var: "{{1}}" }),
                  t("urlSuffixValuePlaceholder"),
                )}
                <p className="text-[10px] text-muted-foreground break-all">
                  {t("finalUrl", { url: slot.url.replace(/\{\{1\}\}/g, valueOf(`button:${slot.index}`) || "{{1}}") })}
                </p>
              </div>
            ))}
          </div>
        )}

        <DialogFooter className="gap-2">
          {selected ? (
            <>
              <Button
                variant="outline"
                onClick={resetSelection}
                className="border-border text-popover-foreground hover:bg-muted"
              >
                <ArrowLeft className="h-4 w-4" />
                {t("back")}
              </Button>
              <Button
                disabled={!canConfirm}
                onClick={confirm}
                className="bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
              >
                {t("send")}
              </Button>
            </>
          ) : (
            <Button
              variant="outline"
              onClick={() => handleOpenChange(false)}
              className="border-border text-popover-foreground hover:bg-muted"
            >
              {t("cancel")}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
