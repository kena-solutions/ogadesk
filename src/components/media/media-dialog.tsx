"use client";

// The picker modal. With a library it is one view: every image this account has
// uploaded, an Upload button at the top right, drag and drop anywhere, and a
// link row. Clicking an image picks it and closes. Without a library it is just
// the drop zone and link row.

import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { ImageIcon, Link2, Loader2, Trash2, Upload } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { UrlInput } from "@/components/ui/url-input";
import { useAuth } from "@/hooks/use-auth";
import { cn } from "@/lib/utils";
import { countFormsUsing, deleteFromLibrary, listLibrary } from "@/lib/media/library-client";
import { LIBRARY_ACCEPT, firstImageFile, formatBytes, isHttpsUrl, mimeLabels, type MediaAsset } from "@/lib/media/library";
import { useImageUpload, type ImageUploader, type UploadedImage } from "./use-image-upload";

interface MediaDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  currentUrl?: string | null;
  library: boolean;
  uploader?: ImageUploader;
  maxBytes?: number;
  /** Restrict to these MIME types (defaults to PNG, JPG, WebP, GIF). */
  allowedTypes?: readonly string[];
  /** Offer "paste an image link". Off where the stored value needs a library file. */
  allowLink?: boolean;
  onPick: (url: string, asset?: MediaAsset) => void;
}

export function MediaDialog({ open, onOpenChange, currentUrl, library, uploader, maxBytes, allowedTypes, allowLink = true, onPick }: MediaDialogProps) {
  const t = useTranslations("MediaPicker");
  const { user, accountId, accountRole } = useAuth();
  const { upload, uploading } = useImageUpload({ uploader, maxBytes, allowedTypes });

  const [dragOver, setDragOver] = useState(false);
  const [link, setLink] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  const [assets, setAssets] = useState<MediaAsset[] | null>(null);
  const [loadingLib, setLoadingLib] = useState(false);
  const [confirm, setConfirm] = useState<{ asset: MediaAsset; forms: number } | null>(null);
  const [deleting, setDeleting] = useState(false);

  const close = useCallback(
    (next: boolean) => {
      onOpenChange(next);
      if (!next) {
        setLink("");
        setConfirm(null);
        setDragOver(false);
      }
    },
    [onOpenChange],
  );

  // Load the library when the dialog first opens.
  const refresh = useCallback(async () => {
    if (!accountId) return;
    setLoadingLib(true);
    try {
      setAssets(await listLibrary(accountId));
    } catch {
      toast.error(t("libraryFailed"));
      setAssets([]);
    } finally {
      setLoadingLib(false);
    }
  }, [accountId, t]);

  useEffect(() => {
    if (open && library && assets === null && !loadingLib) void refresh();
  }, [open, library, assets, loadingLib, refresh]);

  async function handleFile(file: File | null) {
    if (!file) return;
    const result: UploadedImage | null = await upload(file);
    if (!result) return;
    if (result.asset) setAssets((prev) => (prev ? [result.asset!, ...prev] : prev));
    onPick(result.url, result.asset);
    close(false);
  }

  function applyLink() {
    const v = link.trim();
    if (!isHttpsUrl(v)) {
      toast.error(t("invalidLink"));
      return;
    }
    onPick(v);
    close(false);
  }

  const isAdmin = accountRole === "owner" || accountRole === "admin";
  const canDelete = (a: MediaAsset) => isAdmin || (!!user && a.uploaded_by === user.id);

  async function askDelete(asset: MediaAsset) {
    const forms = accountId ? await countFormsUsing(accountId, asset.url).catch(() => 0) : 0;
    setConfirm({ asset, forms });
  }

  async function runDelete() {
    if (!confirm) return;
    setDeleting(true);
    try {
      await deleteFromLibrary(confirm.asset);
      setAssets((prev) => (prev ? prev.filter((a) => a.id !== confirm.asset.id) : prev));
      toast.success(t("deleted"));
      setConfirm(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("deleteFailed"));
    } finally {
      setDeleting(false);
    }
  }

  const fileInput = (
    <input
      ref={fileRef}
      type="file"
      accept={allowedTypes ? allowedTypes.join(",") : LIBRARY_ACCEPT}
      className="hidden"
      onChange={(e) => {
        void handleFile(firstImageFile(e.target.files));
        e.target.value = "";
      }}
    />
  );

  const dropZone = (
    <div
      role="button"
      tabIndex={0}
      aria-label={t("dropAria")}
      onClick={() => !uploading && fileRef.current?.click()}
      onKeyDown={(e) => {
        if ((e.key === "Enter" || e.key === " ") && !uploading) {
          e.preventDefault();
          fileRef.current?.click();
        }
      }}
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragOver(false);
        void handleFile(firstImageFile(e.dataTransfer.files));
      }}
      className={cn(
        "flex min-h-44 cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed px-4 py-8 text-center transition-colors",
        dragOver ? "border-primary bg-primary/5" : "border-border hover:bg-muted/50",
      )}
    >
      {uploading ? (
        <>
          <Loader2 className="text-primary size-6 animate-spin" />
          <p className="text-sm">{t("uploading")}</p>
        </>
      ) : (
        <>
          <Upload className="text-muted-foreground size-6" />
          <p className="text-sm font-medium">{t("dropHere")}</p>
          <p className="text-muted-foreground text-xs">{t("dropHint", { types: mimeLabels(allowedTypes), max: Math.round((maxBytes ?? 5 * 1024 * 1024) / 1024 / 1024) })}</p>
        </>
      )}
    </div>
  );

  const visible = (assets ?? []).filter((a) => !allowedTypes || allowedTypes.includes(a.mime));

  const linkRow = !allowLink ? null : (
    <div className="mt-4 px-1">
      <p className="text-muted-foreground mb-1.5 flex items-center gap-1.5 text-xs">
        <Link2 className="size-3.5" />
        {t("orLink")}
      </p>
      <div className="flex gap-2">
        <UrlInput value={link} onChange={setLink} onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), applyLink())} />
        <Button type="button" variant="outline" onClick={applyLink} disabled={!link.trim()}>
          {t("useLink")}
        </Button>
      </div>
    </div>
  );

  return (
    <Dialog open={open} onOpenChange={(o) => !deleting && close(o)}>
      <DialogContent className="sm:max-w-2xl">
        {confirm ? (
          <>
            <DialogHeader>
              <DialogTitle>{t("deleteTitle")}</DialogTitle>
              <DialogDescription>
                {confirm.forms > 0 ? t("usedBy", { count: confirm.forms }) : t("deleteBody")} {t("deleteElsewhere")}
              </DialogDescription>
            </DialogHeader>
            <div className="flex items-center gap-3 rounded-md border p-2">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={confirm.asset.url} alt="" className="size-14 rounded object-cover" />
              <div className="min-w-0 text-sm">
                <p className="truncate font-medium">{confirm.asset.name}</p>
                <p className="text-muted-foreground text-xs">{formatBytes(confirm.asset.size_bytes)}</p>
              </div>
            </div>
            <DialogFooter>
              <Button variant="outline" disabled={deleting} onClick={() => setConfirm(null)}>
                {t("cancel")}
              </Button>
              <Button variant="destructive" disabled={deleting} onClick={() => void runDelete()}>
                {deleting ? <Loader2 className="size-4 animate-spin" /> : <Trash2 className="size-4" />}
                {t("delete")}
              </Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <div className="flex items-start justify-between gap-3 pr-8">
              <DialogHeader>
                <DialogTitle>{t("title")}</DialogTitle>
                <DialogDescription>{library ? t("description") : t("descriptionUploadOnly")}</DialogDescription>
              </DialogHeader>
              {library ? (
                <Button type="button" size="sm" disabled={uploading} onClick={() => fileRef.current?.click()}>
                  <Upload className="size-4" />
                  {t("upload")}
                </Button>
              ) : null}
            </div>
            {fileInput}

            {library ? (
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragOver(true);
                }}
                onDragLeave={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragOver(false);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragOver(false);
                  void handleFile(firstImageFile(e.dataTransfer.files));
                }}
                className={cn("rounded-lg border-2 border-dashed border-transparent p-1 transition-colors", dragOver && "border-primary bg-primary/5")}
              >
                {uploading ? (
                  <div className="flex min-h-44 flex-col items-center justify-center gap-2">
                    <Loader2 className="text-primary size-6 animate-spin" />
                    <p className="text-sm">{t("uploading")}</p>
                  </div>
                ) : loadingLib || assets === null ? (
                  <div className="flex min-h-44 items-center justify-center">
                    <Loader2 className="text-primary size-5 animate-spin" />
                  </div>
                ) : visible.length === 0 ? (
                  <div className="text-muted-foreground flex min-h-44 flex-col items-center justify-center gap-2 text-center text-sm">
                    <ImageIcon className="size-6" />
                    <p>{t("libraryEmpty")}</p>
                  </div>
                ) : (
                  <ul className="grid max-h-[50vh] grid-cols-3 gap-2 overflow-y-auto p-1 sm:grid-cols-4">
                    {visible.map((a) => {
                      const isCurrent = a.url === currentUrl;
                      return (
                        <li key={a.id} className="group relative">
                          <button
                            type="button"
                            onClick={() => {
                              onPick(a.url, a);
                              close(false);
                            }}
                            title={`${a.name} · ${formatBytes(a.size_bytes)}`}
                            className={cn(
                              "bg-muted ring-offset-background block aspect-square w-full overflow-hidden rounded-md ring-offset-2 transition",
                              isCurrent ? "ring-primary ring-2" : "hover:ring-border hover:ring-2",
                            )}
                          >
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={a.url} alt={a.name} loading="lazy" className="size-full object-cover" />
                            {isCurrent ? (
                              <span className="bg-background/90 absolute right-1 bottom-1 rounded px-1.5 py-0.5 text-[10px] font-medium">{t("inUse")}</span>
                            ) : null}
                          </button>
                          {canDelete(a) ? (
                            <button
                              type="button"
                              onClick={() => void askDelete(a)}
                              aria-label={t("deleteAria", { name: a.name })}
                              className="bg-background/90 text-muted-foreground hover:text-destructive absolute top-1 right-1 rounded p-1 opacity-0 shadow-sm transition group-focus-within:opacity-100 group-hover:opacity-100"
                            >
                              <Trash2 className="size-3.5" />
                            </button>
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>
                )}
                {linkRow}
              </div>
            ) : (
              <div>
                {dropZone}
                {linkRow}
              </div>
            )}

            <DialogFooter>
              <Button variant="outline" onClick={() => close(false)}>
                {t("cancel")}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
