"use client";

// The tag menu on one contact (inbox panel): the same list as the Contacts Tags filter - new tag box, multi-select,
// delete x, auto-tag settings gear - plus "Suggest tags". The caller owns which tags the contact has.

import { useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Plus, Settings, Sparkles } from "lucide-react";

import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { TagPickerList, useCreateTag } from "@/components/tags/tag-picker";
import { DeleteTagDialog } from "@/components/contacts/delete-tag-dialog";
import { AutoTagDialog, useCanSetAutoTagging } from "@/components/settings/auto-tag-settings";
import { clearTagUsageCache, fetchTagUsage } from "@/lib/contacts/tag-usage";
import { createClient } from "@/lib/supabase/client";
import type { Tag } from "@/types";

export function TagPopover({
  allTags,
  selectedIds,
  onToggle,
  onTagsChanged,
  canCreate,
  canDelete,
  disabled,
  onSuggest,
  label,
}: {
  allTags: Tag[];
  selectedIds: string[];
  /** Add the tag to the contact, or remove it when it is already on. */
  onToggle: (tag: Tag) => void;
  /** The workspace's tag list changed (a tag was created or deleted). */
  onTagsChanged: (next: Tag[]) => void;
  canCreate: boolean;
  canDelete: boolean;
  disabled?: boolean;
  /** Shows "Suggest tags" at the bottom when given. */
  onSuggest?: () => void;
  label: ReactNode;
}) {
  const t = useTranslations("Contacts.page");
  const tAutoTag = useTranslations("Settings.autoTag");
  const tSuggest = useTranslations("Inbox.tagSuggestions");
  const canSetAutoTagging = useCanSetAutoTagging();
  const [open, setOpen] = useState(false);
  const [autoTagOpen, setAutoTagOpen] = useState(false);
  const [toDelete, setToDelete] = useState<Tag | null>(null);
  const [deleting, setDeleting] = useState(false);

  const { create, creating } = useCreateTag(allTags, (tag) => onTagsChanged([...allTags, tag]));

  async function createAndAdd(name: string) {
    const tag = await create(name);
    if (tag) onToggle(tag);
  }

  async function confirmDelete() {
    if (!toDelete) return;
    setDeleting(true);
    const { error } = await createClient().from("tags").delete().eq("id", toDelete.id);
    setDeleting(false);
    if (error) return void toast.error(t("tagManage.deleteFailed"));
    clearTagUsageCache();
    toast.success(t("tagManage.deleted", { name: toDelete.name }));
    onTagsChanged(allTags.filter((tg) => tg.id !== toDelete.id));
    setToDelete(null);
  }

  return (
    <>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          disabled={disabled}
          className="inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-primary transition-colors hover:bg-primary/10 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Plus className="h-3 w-3" />
          {label}
        </PopoverTrigger>
        <PopoverContent align="end" className="w-64 p-0">
          <div className="flex items-center justify-between border-b border-border px-3 py-2">
            <span className="text-sm font-medium text-popover-foreground">{t("tagsButton")}</span>
            {canSetAutoTagging && (
              <button
                type="button"
                onClick={() => setAutoTagOpen(true)}
                title={tAutoTag("title")}
                aria-label={tAutoTag("title")}
                className="cursor-pointer rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <Settings className="size-3.5" />
              </button>
            )}
          </div>
          <TagPickerList
            tags={allTags}
            selectedIds={selectedIds}
            onToggle={onToggle}
            onCreate={createAndAdd}
            creating={creating}
            canCreate={canCreate}
            onDelete={canDelete ? setToDelete : undefined}
            onWarmDelete={(tag) => void fetchTagUsage(tag.id).catch(() => undefined)}
            filterOnType
          />
          {onSuggest && (
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onSuggest();
              }}
              className="flex w-full cursor-pointer items-center gap-2 border-t border-border px-3 py-2 text-sm text-popover-foreground hover:bg-muted"
            >
              <Sparkles className="h-3.5 w-3.5 text-primary" />
              {tSuggest("suggestTags")}
            </button>
          )}
        </PopoverContent>
      </Popover>
      {canSetAutoTagging && <AutoTagDialog open={autoTagOpen} onOpenChange={setAutoTagOpen} />}
      {toDelete && (
        <DeleteTagDialog tag={toDelete} busy={deleting} onCancel={() => setToDelete(null)} onConfirm={() => void confirmDelete()} />
      )}
    </>
  );
}
