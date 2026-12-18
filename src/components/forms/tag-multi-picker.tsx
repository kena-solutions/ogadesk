'use client';

// Pick several existing tags for a form. Chosen tags show as removable chips; "Add tag" opens the same tag list the
// Contacts filter uses (type to narrow it, Enter creates a new tag), so it stays usable with hundreds of tags.

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Plus, X } from 'lucide-react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { TagPickerList, useCreateTag } from '@/components/tags/tag-picker';
import { DeleteTagDialog } from '@/components/contacts/delete-tag-dialog';
import { clearTagUsageCache, fetchTagUsage } from '@/lib/contacts/tag-usage';
import { useCan } from '@/hooks/use-can';
import { createClient } from '@/lib/supabase/client';
import type { Tag } from '@/types';

export function TagMultiPicker({
  value,
  onChange,
  disabled,
}: {
  value: string[];
  onChange: (ids: string[]) => void;
  disabled?: boolean;
}) {
  const t = useTranslations('Forms.settings');
  const tManage = useTranslations('Contacts.page');
  const canCreate = useCan('edit-settings');
  const [tags, setTags] = useState<Tag[] | null>(null);
  const [toDelete, setToDelete] = useState<Tag | null>(null);
  const [deleting, setDeleting] = useState(false);
  const { create, creating } = useCreateTag(tags ?? [], (tag) => setTags((cur) => [...(cur ?? []), tag].sort((a, b) => a.name.localeCompare(b.name))));

  useEffect(() => {
    let cancelled = false;
    createClient()
      .from('tags')
      .select('*')
      .order('name')
      .then(({ data }) => {
        if (!cancelled) setTags((data ?? []) as Tag[]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function confirmDelete() {
    if (!toDelete) return;
    setDeleting(true);
    const { error } = await createClient().from('tags').delete().eq('id', toDelete.id);
    setDeleting(false);
    if (error) return void toast.error(tManage('tagManage.deleteFailed'));
    clearTagUsageCache();
    toast.success(tManage('tagManage.deleted', { name: toDelete.name }));
    setTags((cur) => (cur ?? []).filter((tg) => tg.id !== toDelete.id));
    onChange(value.filter((id) => id !== toDelete.id));
    setToDelete(null);
  }

  if (tags === null) return null;
  const byId = new Map(tags.map((tg) => [tg.id, tg]));
  // A tag deleted since it was picked has nothing to show, so it is not listed.
  const chosen = value.flatMap((id) => (byId.has(id) ? [byId.get(id)!] : []));
  const toggle = (id: string) => onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id]);

  return (
    <div className="space-y-2">
      {chosen.length > 0 ? (
        <div className="flex flex-wrap gap-1.5">
          {chosen.map((tg) => (
            <span key={tg.id} className="border-border bg-muted inline-flex items-center gap-1.5 rounded-full border py-0.5 pr-1 pl-2.5 text-xs">
              <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: tg.color }} aria-hidden />
              {tg.name}
              <button
                type="button"
                disabled={disabled}
                aria-label={t('tagExistingRemove', { name: tg.name })}
                onClick={() => toggle(tg.id)}
                className="hover:bg-background rounded-full p-0.5 disabled:opacity-50"
              >
                <X className="size-3" />
              </button>
            </span>
          ))}
        </div>
      ) : null}
      <Popover>
        <PopoverTrigger render={<Button type="button" variant="outline" size="sm" disabled={disabled} className="gap-1" />}>
          <Plus className="size-3.5" />
          {t('tagExistingAdd')}
        </PopoverTrigger>
        <PopoverContent align="start" className="w-64 p-0">
          <TagPickerList
            filterOnType
            tags={tags}
            selectedIds={value}
            canCreate={canCreate && !disabled}
            creating={creating}
            onToggle={(tag) => toggle(tag.id)}
            onDelete={canCreate && !disabled ? setToDelete : undefined}
            onWarmDelete={(tag) => void fetchTagUsage(tag.id).catch(() => undefined)}
            onCreate={async (name) => {
              const tag = await create(name);
              if (tag) onChange([...value, tag.id]);
            }}
          />
        </PopoverContent>
      </Popover>
      {toDelete && <DeleteTagDialog tag={toDelete} busy={deleting} onCancel={() => setToDelete(null)} onConfirm={() => void confirmDelete()} />}
    </div>
  );
}
