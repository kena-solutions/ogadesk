"use client";

import { LimitNudge } from "@/components/billing/limit-nudge";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { ClipboardList, Copy, Loader2, MessageCircle, MoreHorizontal, Plus, Trash2 } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { GatedButton } from "@/components/ui/gated-button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { EmptyState } from "@/components/dashboard/empty-state";
import { useAuth } from "@/hooks/use-auth";
import { useCan } from "@/hooks/use-can";
import { useUrlAction } from "@/hooks/use-url-action";
import { useFeatureGate } from "@/hooks/use-feature-gate";
import { createClient } from "@/lib/supabase/client";
import { TEMPLATE_SLUGS } from "@/lib/forms/template-slugs";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ShareDialog } from "@/components/forms/share-dialog";
import { rowActions, type RowAction } from "@/components/forms/row-actions";
import { FormStatsCell } from "@/components/forms/form-stats";
import { bulkActions, type BulkAction } from "@/components/forms/bulk-actions";
import { FormsBulkActionsMenu } from "@/components/forms/bulk-actions-menu";
import { parseFormStats } from "@/lib/forms/stats";

interface FormListRow {
  id: string;
  public_id: string;
  kind: "lead" | "support";
  name: string;
  status: "draft" | "active" | "paused";
  /** Pre-computed by a scheduled job (migration 087); null until the first refresh. */
  stats_cache?: unknown;
  /** The connected domain the form's links use. */
  domain_id?: string | null;
}

interface Usage {
  planName: string;
  forms: { used: number; limit: number | null };
  leads: { used: number; held: number; limit: number | null };
}

export default function FormsPage() {
  const t = useTranslations("Forms.list");
  const tGate = useTranslations("GatedButton");
  const router = useRouter();
  const { accountId } = useAuth();
  const canManage = useCan("manage-forms");
  const canDelete = useCan("delete-forms");
  const [forms, setForms] = useState<FormListRow[] | null>(null);
  const [usage, setUsage] = useState<Usage | null>(null);
  const [newOpen, setNewOpen] = useState(false);
  // Command palette "Create form" links here with ?new=1.
  const searchParams = useSearchParams();
  const initialKind = searchParams.get("kind") === "support" ? "support" : searchParams.get("kind") === "lead" ? "lead" : null;
  // `?new=1&kind=support` (from Integrations → Add account → Website Chat) opens straight on the template step.
  const [startKind, setStartKind] = useState<"lead" | "support" | null>(null);
  useUrlAction("new", () => { setStartKind(initialKind); setNewOpen(true); }, canManage);
  const [archivedRows, setArchivedRows] = useState<FormListRow[]>([]);
  const [tab, setTab] = useState<"all" | "published" | "unpublished" | "archived">("all");
  const [shareFor, setShareFor] = useState<FormListRow | null>(null);
  // One confirmation dialog for every destructive row action.
  const [confirm, setConfirm] = useState<{ action: "archive" | "unpublish" | "delete"; form: FormListRow } | null>(null);
  const [working, setWorking] = useState(false);
  // Multi-select: ids from either the live list or the Archived list, never both.
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkConfirm, setBulkConfirm] = useState<"archive" | "unpublish" | "delete" | null>(null);

  const load = useCallback(async () => {
    if (!accountId) return;
    const supabase = createClient();
    const [f, u, a] = await Promise.all([
      supabase
        .from("forms")
        .select("id, public_id, kind, name, status, stats_cache, domain_id:settings->>domainId")
        .eq("account_id", accountId)
        .is("archived_at", null)
        .order("created_at", { ascending: false }),
      fetch("/api/forms/usage").then((r) => (r.ok ? (r.json() as Promise<Usage>) : null)).catch(() => null),
      supabase
        .from("forms")
        .select("id, public_id, kind, name, status")
        .eq("account_id", accountId)
        .not("archived_at", "is", null)
        .order("archived_at", { ascending: false }),
    ]);
    setArchivedRows((a.data as FormListRow[] | null) ?? []);
    setForms((f.data as FormListRow[] | null) ?? []);
    setUsage(u);
  }, [accountId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  // Stats come pre-computed on each form row (refreshed every few minutes by a cron job).
  const stats = useMemo(() => new Map((forms ?? []).map((f) => [f.id, parseFormStats(f.stats_cache)] as const)), [forms]);

  const linkFor = (f: FormListRow) => `${window.location.origin}/f/${f.public_id}`;

  async function duplicate(f: FormListRow) {
    const res = await fetch(`/api/forms/${f.id}/duplicate`, { method: "POST" });
    const json = (await res.json().catch(() => ({}))) as { form?: { id: string }; error?: string };
    if (!res.ok || !json.form) return toast.error(json.error ?? t("duplicateFailed"));
    router.push(`/forms/${json.form.id}`);
  }

  async function call(url: string, init: RequestInit, okKey: string) {
    setWorking(true);
    const res = await fetch(url, init);
    setWorking(false);
    if (!res.ok) {
      const j = (await res.json().catch(() => ({}))) as { error?: string };
      toast.error(j.error ?? t("actionFailed"));
      return false;
    }
    toast.success(t(okKey));
    await load();
    return true;
  }

  const setStatus = (f: FormListRow, status: "active" | "paused") =>
    call(`/api/forms/${f.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status }) }, status === "active" ? "published" : "unpublished");

  async function runRowAction(action: RowAction, f: FormListRow) {
    switch (action) {
      case "edit":
        return router.push(`/forms/${f.id}`);
      case "settings":
        return router.push(`/forms/${f.id}?settings=1`);
      case "share":
        return setShareFor(f);
      case "duplicate":
        return void duplicate(f);
      case "export": {
        const a = document.createElement("a");
        a.href = `/api/forms/${f.id}/export`;
        a.click();
        return;
      }
      case "publish":
        // A first publish opens Share, like in the editor.
        if (await setStatus(f, "active")) setShareFor(f);
        return;
      case "unpublish":
        return setConfirm({ action: "unpublish", form: f });
      case "archive":
        return setConfirm({ action: "archive", form: f });
      case "delete":
        return setConfirm({ action: "delete", form: f });
      case "restore":
        return void call(`/api/forms/${f.id}/restore`, { method: "POST" }, "restored");
    }
  }

  const shown = useMemo(
    () => (forms ?? []).filter((f) => (tab === "published" ? f.status === "active" : tab === "unpublished" ? f.status !== "active" : true)),
    [forms, tab],
  );
  const count = (f: (r: FormListRow) => boolean) => (forms ?? []).filter(f).length;
  const archivedIds = useMemo(() => new Set(archivedRows.map((f) => f.id)), [archivedRows]);
  const selectedRows = useMemo(() => [...(forms ?? []), ...archivedRows].filter((f) => selected.has(f.id)), [forms, archivedRows, selected]);
  const selArchived = selectedRows.length > 0 && selectedRows.every((f) => archivedIds.has(f.id));

  function toggle(id: string, on: boolean) {
    setSelected((prev) => {
      // Switching lists starts a new selection so the bar is never ambiguous.
      const next = new Set(prev.size > 0 && archivedIds.has(id) !== archivedIds.has([...prev][0]) ? [] : prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  async function runBulk(action: BulkAction) {
    const rows = selectedRows;
    const json = { "Content-Type": "application/json" };
    const jobs = rows.flatMap((f): Promise<Response>[] => {
      switch (action) {
        case "publish":
          return f.status === "active" ? [] : [fetch(`/api/forms/${f.id}`, { method: "PATCH", headers: json, body: JSON.stringify({ status: "active" }) })];
        case "unpublish":
          return f.status !== "active" ? [] : [fetch(`/api/forms/${f.id}`, { method: "PATCH", headers: json, body: JSON.stringify({ status: "paused" }) })];
        case "duplicate":
          return [fetch(`/api/forms/${f.id}/duplicate`, { method: "POST" })];
        case "archive":
          return [fetch(`/api/forms/${f.id}`, { method: "DELETE" })];
        case "restore":
          return [fetch(`/api/forms/${f.id}/restore`, { method: "POST" })];
        case "delete":
          return [fetch(`/api/forms/${f.id}?permanent=1`, { method: "DELETE" })];
      }
    });
    setWorking(true);
    const results = await Promise.all(jobs.map((j) => j.then((r) => r.ok).catch(() => false)));
    setWorking(false);
    const failed = results.filter((ok) => !ok).length;
    const done = results.length - failed;
    if (failed > 0) toast.error(t("bulk.partial", { done, failed }));
    else toast.success(t("bulk.done", { count: done }));
    setSelected(new Set());
    setBulkConfirm(null);
    await load();
  }

  function onBulkAction(a: BulkAction) {
    if (a === "archive" || a === "unpublish" || a === "delete") return setBulkConfirm(a);
    void runBulk(a);
  }

  async function runConfirmed() {
    if (!confirm) return;
    const { action, form } = confirm;
    const ok =
      action === "unpublish"
        ? await setStatus(form, "paused")
        : action === "archive"
          ? await call(`/api/forms/${form.id}`, { method: "DELETE" }, "archived")
          : await call(`/api/forms/${form.id}?permanent=1`, { method: "DELETE" }, "deleted");
    if (ok) setConfirm(null);
  }

  function RowMenu({ form, archived }: { form: FormListRow; archived: boolean }) {
    const items = rowActions({ status: form.status, archived, canManage, canDelete });
    return (
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label={t("more")} />}>
          <MoreHorizontal className="size-4" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {items.map((i) => (
            <div key={i.action}>
              {i.separatorBefore ? <DropdownMenuSeparator /> : null}
              <DropdownMenuItem variant={i.destructive ? "destructive" : undefined} disabled={!i.enabled} onClick={() => void runRowAction(i.action, form)}>
                {t(`action.${i.action}`)}
              </DropdownMenuItem>
            </div>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    );
  }

  if (forms === null) {
    return (
      <div className="flex h-64 items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-primary" />
      </div>
    );
  }

  const near = (u: number, l: number | null) => l !== null && l > 0 && u / l >= 0.8;

  const selectionBar = (
  <div className="flex items-center justify-between gap-4 rounded-lg border border-border bg-muted/40 px-4 py-2">
    <p className="text-sm text-foreground">{t(selArchived ? "bulk.selectedCountArchived" : "bulk.selectedCount", { count: selected.size })}</p>
    <div className="flex items-center gap-2">
      <Button variant="ghost" size="sm" onClick={() => setSelected(new Set())} className="text-muted-foreground hover:text-foreground">
        {t("bulk.clear")}
      </Button>
      {(() => {
        const b = bulkActions({ statuses: selectedRows.map((f) => f.status), archived: selArchived, canManage, canDelete });
        return (
          <>
            <FormsBulkActionsMenu items={b.menu} disabled={working} onAction={onBulkAction} />
            <GatedButton variant="destructive" size="sm" canAct={b.danger.enabled} gateReason={tGate("reasons.manageForms")} disabled={working} onClick={() => onBulkAction(b.danger.action)}>
              <Trash2 className="size-4" />
              {t(selArchived ? "bulk.deleteSelected" : "bulk.archiveSelected")}
            </GatedButton>
          </>
        );
      })()}
    </div>
  </div>
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">{t("subtitle")}</p>
        <div className="flex items-center gap-2">
          <LimitNudge limitKey="forms_max" />
          <GatedButton canAct={canManage} gateReason={tGate("reasons.manageForms")} onClick={() => setNewOpen(true)}>
            <Plus className="h-4 w-4" />
            {t("new")}
          </GatedButton>
        </div>
      </div>

      {usage ? (
        <p className={`text-xs ${near(usage.forms.used, usage.forms.limit) || near(usage.leads.used, usage.leads.limit) ? "text-amber-600" : "text-muted-foreground"}`}>
          {t("usage", {
            forms: usage.forms.used,
            formsLimit: usage.forms.limit === null ? t("unlimited") : String(usage.forms.limit),
            leads: usage.leads.used,
            leadsLimit: usage.leads.limit === null ? t("unlimited") : String(usage.leads.limit),
          })}
          {usage.leads.held > 0 ? ` ${t("held", { count: usage.leads.held })}` : ""}
        </p>
      ) : null}

      {usage && usage.leads.held > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/40 bg-amber-500/5 px-3 py-2 text-sm">
          <span className="text-amber-700 dark:text-amber-400">{t("heldBanner", { count: usage.leads.held })}</span>
          <Button size="sm" variant="outline" render={<Link href="/settings?tab=billing" />}>
            {t("seePlans")}
          </Button>
        </div>
      ) : null}

      <Tabs
        value={tab}
        onValueChange={(v) => {
          setTab(v as typeof tab);
          setSelected(new Set());
        }}
      >
        <TabsList>
          <TabsTrigger value="all">{t("tabs.all", { count: forms.length })}</TabsTrigger>
          <TabsTrigger value="published">{t("tabs.published", { count: count((f) => f.status === "active") })}</TabsTrigger>
          <TabsTrigger value="unpublished">{t("tabs.unpublished", { count: count((f) => f.status !== "active") })}</TabsTrigger>
          <TabsTrigger value="archived">{t("tabs.archived", { count: archivedRows.length })}</TabsTrigger>
        </TabsList>
      </Tabs>

      {selected.size > 0 && selectionBar}

      {tab === "archived" ? null : forms.length === 0 ? (
        <EmptyState title={t("emptyTitle")} hint={t("emptyHint")} icon={ClipboardList} />
      ) : shown.length === 0 ? (
        <EmptyState title={t("tabEmpty")} icon={ClipboardList} />
      ) : (
        <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
          <li className="flex items-center gap-3 px-4 py-2 text-xs text-muted-foreground">
            <Checkbox
              aria-label={t("bulk.selectAll")}
              checked={shown.every((f) => selected.has(f.id))}
              onCheckedChange={(on) => setSelected(on ? new Set(shown.map((f) => f.id)) : new Set())}
            />
            {t("bulk.selectAll")}
          </li>
          {shown.map((f) => {
            const s = stats.get(f.id) ?? null;
            return (
              <li key={f.id} className="flex items-center gap-3 px-4 py-3 hover:bg-muted/50">
                <Checkbox aria-label={f.name} checked={selected.has(f.id)} onCheckedChange={(on) => toggle(f.id, Boolean(on))} />
                <button type="button" onClick={() => router.push(`/forms/${f.id}`)} className="flex min-w-0 flex-1 items-center gap-3 text-left">
                  <span title={f.kind === "support" ? t("kindSupport") : t("kindLead")} className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                    {f.kind === "support" ? <MessageCircle className="size-4" /> : <ClipboardList className="size-4" />}
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium text-foreground">{f.name}</span>
                    {/* Phones: the headline numbers under the name (the stats cluster is hidden there). */}
                    {s ? <span className="block text-xs text-muted-foreground sm:hidden">{[t("leadsShort", { count: s.leads }), s.conversion === null ? null : `${s.conversion}%`].filter(Boolean).join(" · ")}</span> : null}
                  </span>
                </button>
                <FormStatsCell stats={s} />
                {s && s.attention > 0 ? (
                  <Badge variant="outline" className="border-amber-500/40 text-amber-600">
                    {t("attention", { count: s.attention })}
                  </Badge>
                ) : null}
                <Badge variant={f.status === "active" ? "default" : "outline"}>{t(`status.${f.status}`)}</Badge>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t("copyLink")}
                  title={t("copyLink")}
                  onClick={async () => {
                    await navigator.clipboard.writeText(linkFor(f));
                    toast.success(t("copied"));
                  }}
                >
                  <Copy className="size-4" />
                </Button>
                <RowMenu form={f} archived={false} />
              </li>
            );
          })}
        </ul>
      )}

      {tab === "archived" &&
        (archivedRows.length === 0 ? (
          <EmptyState title={t("tabEmpty")} icon={ClipboardList} />
        ) : (
          <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
            <li className="flex items-center gap-3 px-4 py-2 text-xs text-muted-foreground">
              <Checkbox
                aria-label={t("bulk.selectAll")}
                checked={archivedRows.every((f) => selected.has(f.id))}
                onCheckedChange={(on) => setSelected(on ? new Set(archivedRows.map((f) => f.id)) : new Set())}
              />
              {t("bulk.selectAll")}
            </li>
            {archivedRows.map((f) => (
              <li key={f.id} className="flex items-center gap-3 px-4 py-2.5">
                <Checkbox aria-label={f.name} checked={selected.has(f.id)} onCheckedChange={(on) => toggle(f.id, Boolean(on))} />
                <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground">{f.name}</span>
                <RowMenu form={f} archived />
              </li>
            ))}
          </ul>
        ))}

      <NewFormDialog open={newOpen} initialKind={startKind} onOpenChange={(o) => { setNewOpen(o); if (!o) setStartKind(null); }} onCreated={(id) => router.push(`/forms/${id}`)} />

      {shareFor && (
        <ShareDialog
          open
          onOpenChange={(o) => !o && setShareFor(null)}
          kind={shareFor.kind}
          publicId={shareFor.public_id}
          published={shareFor.status === "active"}
          domainId={shareFor.domain_id ?? undefined}
        />
      )}

      <Dialog open={!!bulkConfirm} onOpenChange={(o) => !o && !working && setBulkConfirm(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{bulkConfirm ? t(`bulk.confirm.${bulkConfirm}.title`, { count: selected.size }) : ""}</DialogTitle>
            <DialogDescription>{bulkConfirm ? t(`bulk.confirm.${bulkConfirm}.body`) : ""}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" disabled={working} onClick={() => setBulkConfirm(null)}>
              {t("cancel")}
            </Button>
            <Button variant={bulkConfirm === "unpublish" ? "default" : "destructive"} disabled={working} onClick={() => bulkConfirm && void runBulk(bulkConfirm)}>
              {working ? <Loader2 className="size-4 animate-spin" /> : null}
              {bulkConfirm ? t(`bulk.confirm.${bulkConfirm}.cta`) : ""}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!confirm} onOpenChange={(o) => !o && !working && setConfirm(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{confirm ? t(`confirm.${confirm.action}.title`, { name: confirm.form.name }) : ""}</DialogTitle>
            <DialogDescription>{confirm ? t(`confirm.${confirm.action}.body`) : ""}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" disabled={working} onClick={() => setConfirm(null)}>
              {t("cancel")}
            </Button>
            <Button variant={confirm?.action === "unpublish" ? "default" : "destructive"} disabled={working} onClick={() => void runConfirmed()}>
              {working ? <Loader2 className="size-4 animate-spin" /> : null}
              {confirm ? t(`confirm.${confirm.action}.cta`) : ""}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function NewFormDialog({ open, initialKind, onOpenChange, onCreated }: { open: boolean; initialKind: "lead" | "support" | null; onOpenChange: (o: boolean) => void; onCreated: (id: string) => void }) {
  const t = useTranslations("Forms.new");
  const ts = useTranslations("Forms.templates");
  const featureOn = useFeatureGate();
  const [kind, setKind] = useState<"lead" | "support" | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setKind(open ? initialKind : null);
    if (!open) setName("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  async function create(template: string) {
    setBusy(true);
    const res = await fetch("/api/forms", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ template, name: name.trim() || undefined }),
    });
    const json = (await res.json().catch(() => ({}))) as { form?: { id: string }; error?: string };
    setBusy(false);
    if (!res.ok || !json.form) return toast.error(json.error ?? t("failed"));
    onOpenChange(false);
    onCreated(json.form.id);
  }

  const templates = TEMPLATE_SLUGS.filter((s) => (kind === "support" ? s.startsWith("support") : !s.startsWith("support")))
    // The two support buttons each open one channel.
    .filter((s) => (s === "support_chat" ? featureOn("form.liveChat") : s === "support" ? featureOn("form.whatsapp") : true));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{kind ? t("pickTemplate") : t("title")}</DialogTitle>
          <DialogDescription>{kind ? t("nameHint") : t("question")}</DialogDescription>
        </DialogHeader>
        {!kind ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <button type="button" onClick={() => setKind("lead")} className="rounded-xl border border-border p-4 text-left transition-colors hover:border-primary hover:bg-primary/5">
              <ClipboardList className="mb-2 size-5 text-primary" />
              <div className="text-sm font-medium">{t("leadTitle")}</div>
              <div className="mt-1 text-xs text-muted-foreground">{t("leadHint")}</div>
            </button>
            <button type="button" onClick={() => setKind("support")} className="rounded-xl border border-border p-4 text-left transition-colors hover:border-primary hover:bg-primary/5">
              <MessageCircle className="mb-2 size-5 text-primary" />
              <div className="text-sm font-medium">{t("supportTitle")}</div>
              <div className="mt-1 text-xs text-muted-foreground">{t("supportHint")}</div>
            </button>
          </div>
        ) : (
          <div className="space-y-3">
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={t("namePlaceholder")} maxLength={120} />
            <div className="grid gap-2 sm:grid-cols-2">
              {templates.map((s) => (
                <button
                  key={s}
                  type="button"
                  disabled={busy}
                  onClick={() => void create(s)}
                  className="rounded-lg border border-border p-3 text-left transition-colors hover:border-primary hover:bg-primary/5 disabled:opacity-60"
                >
                  <div className="text-sm font-medium">{ts(`${s}.name`)}</div>
                  <div className="mt-0.5 text-xs text-muted-foreground">{ts(`${s}.description`)}</div>
                </button>
              ))}
            </div>
            <Button variant="ghost" size="sm" onClick={() => setKind(null)} disabled={busy}>
              {t("back")}
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
