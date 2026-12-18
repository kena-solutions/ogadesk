'use client';

// A select you can add to and clean up on the spot, built on the same popover as the tag picker: type to narrow the
// list, press Enter (or "Create") to add what you typed, click a row to choose it, x to delete it (asks first).
// Used for custom fields and the workspace's reusable UTM values.

import { Check, ChevronsUpDown, Loader2, Plus, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';

export interface PickerItem {
  id: string;
  label: string;
  /** Small grey text after the label (e.g. the field type). */
  hint?: string;
  /** Built-in choice: can be picked but never deleted. */
  fixed?: boolean;
}

export function CreatablePicker({
  items,
  value,
  onChange,
  onCreate,
  onDelete,
  placeholder,
  fallbackLabel,
  noneLabel,
  deleteWarning,
  disabled,
  canCreate = true,
  canDelete = true,
  maxLength = 60,
}: {
  items: PickerItem[];
  /** The chosen item id, or '' / undefined for none. */
  value?: string;
  /** Called with the id, or undefined when "None" is chosen. */
  onChange: (id: string | undefined) => void;
  /** Create from the typed text; resolves to the new item's id (it is selected) or null when it failed. */
  onCreate?: (name: string) => Promise<string | null>;
  onDelete?: (id: string) => Promise<void>;
  placeholder: string;
  /** Shown as the choice when `value` is not in `items` (e.g. a value deleted from the library). */
  fallbackLabel?: string;
  /** Shows a "None" row at the top that clears the choice. */
  noneLabel?: string;
  /** Extra sentence in the delete confirmation. */
  deleteWarning?: string;
  disabled?: boolean;
  canCreate?: boolean;
  canDelete?: boolean;
  maxLength?: number;
}) {
  const t = useTranslations('Forms.picker');
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState<string | null>(null);

  const q = text.trim().toLowerCase();
  const shown = q ? items.filter((i) => i.label.toLowerCase().includes(q)) : items;
  const exact = items.some((i) => i.label.toLowerCase() === q);
  const selected = items.find((i) => i.id === value);
  const showCreate = Boolean(onCreate && canCreate && q && !exact);

  async function create() {
    if (!onCreate || !text.trim() || busy) return;
    setBusy(true);
    const id = await onCreate(text.trim());
    setBusy(false);
    if (id) {
      onChange(id);
      setText('');
      setOpen(false);
    }
  }

  async function remove(id: string) {
    if (!onDelete) return;
    setBusy(true);
    await onDelete(id);
    setBusy(false);
    setConfirming(null);
    if (id === value) onChange(undefined);
  }

  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) {
          setText('');
          setConfirming(null);
        }
      }}
    >
      <PopoverTrigger
        render={<Button type="button" variant="outline" disabled={disabled} className="h-9 w-full justify-between bg-muted px-2 font-normal" />}
      >
        <span className={cn('truncate', !selected && !fallbackLabel && 'text-muted-foreground')}>{selected ? selected.label : fallbackLabel || placeholder}</span>
        <ChevronsUpDown className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 p-0">
        <div className="flex items-center gap-1.5 border-b border-border p-2">
          <Input
            autoFocus
            value={text}
            maxLength={maxLength}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                if (showCreate) void create();
                else if (shown.length === 1) {
                  onChange(shown[0].id);
                  setOpen(false);
                }
              }
            }}
            placeholder={onCreate && canCreate ? t('searchOrCreate') : t('search')}
            className="h-8 bg-muted text-sm"
          />
          {showCreate ? (
            <Button type="button" size="icon-sm" variant="ghost" disabled={busy} onClick={() => void create()} aria-label={t('create', { name: text.trim() })} title={t('create', { name: text.trim() })} className="shrink-0 text-muted-foreground hover:text-primary">
              {busy ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />}
            </Button>
          ) : null}
        </div>
        <div className="max-h-64 overflow-y-auto py-1">
          {noneLabel && !q ? (
            <button type="button" onClick={() => { onChange(undefined); setOpen(false); }} className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm text-muted-foreground hover:bg-muted">
              <Check className={cn('size-4 shrink-0', value ? 'opacity-0' : 'text-primary')} aria-hidden />
              {noneLabel}
            </button>
          ) : null}
          {shown.length === 0 && !showCreate ? <p className="px-3 py-4 text-center text-xs text-muted-foreground">{t('empty')}</p> : null}
          {showCreate ? (
            <button type="button" onClick={() => void create()} className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm text-primary hover:bg-muted">
              <Plus className="size-4 shrink-0" aria-hidden />
              <span className="truncate">{t('create', { name: text.trim() })}</span>
            </button>
          ) : null}
          {shown.map((i) =>
            confirming === i.id ? (
              <div key={i.id} className="space-y-1.5 bg-destructive/5 px-3 py-2 text-xs">
                <p>{t('confirmDelete', { name: i.label })}{deleteWarning ? ` ${deleteWarning}` : ''}</p>
                <div className="flex gap-1.5">
                  <Button type="button" size="xs" variant="destructive" disabled={busy} onClick={() => void remove(i.id)}>
                    {busy ? <Loader2 className="size-3 animate-spin" /> : t('delete')}
                  </Button>
                  <Button type="button" size="xs" variant="ghost" disabled={busy} onClick={() => setConfirming(null)}>
                    {t('cancel')}
                  </Button>
                </div>
              </div>
            ) : (
              <div key={i.id} className="group/row flex items-center hover:bg-muted">
                <button type="button" onClick={() => { onChange(i.id); setOpen(false); }} className="flex min-w-0 flex-1 items-center gap-2 px-3 py-1.5 text-left text-sm">
                  <Check className={cn('size-4 shrink-0', i.id === value ? 'text-primary' : 'opacity-0')} aria-hidden />
                  <span className="truncate">{i.label}</span>
                  {i.hint ? <span className="ml-auto shrink-0 text-xs text-muted-foreground">{i.hint}</span> : null}
                </button>
                {onDelete && canDelete && !i.fixed ? (
                  <button type="button" aria-label={t('deleteItem', { name: i.label })} onClick={() => setConfirming(i.id)} className="mr-2 rounded p-1 text-muted-foreground opacity-0 hover:text-destructive focus:opacity-100 group-hover/row:opacity-100">
                    <X className="size-3.5" />
                  </button>
                ) : null}
              </div>
            ),
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
