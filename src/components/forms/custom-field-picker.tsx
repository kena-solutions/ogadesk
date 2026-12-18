'use client';

// Pick a contact custom field, or create / delete one right there. Replaces the plain selects ("Save the score to",
// "Also save it on the contact") so nobody has to leave the form editor to make a field.

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';

import { useCan } from '@/hooks/use-can';
import { CreatablePicker, type PickerItem } from './creatable-picker';
import type { FormEditorData } from './use-form-data';

export function CustomFieldPicker({
  data,
  types,
  createType,
  value,
  onChange,
  idPrefix = '',
  builtIns = [],
  placeholder,
  noneLabel,
  disabled,
}: {
  data: FormEditorData;
  /** Field types that may be chosen. */
  types: string[];
  /** The type a field created here gets. */
  createType: string;
  /** The chosen field's id (with `idPrefix` in front, e.g. "cf:"), or a built-in's id. */
  value?: string;
  onChange: (id: string | undefined) => void;
  idPrefix?: string;
  /** Extra non-deletable choices shown first (e.g. "Company"). */
  builtIns?: PickerItem[];
  placeholder: string;
  noneLabel?: string;
  disabled?: boolean;
}) {
  const t = useTranslations('Forms.picker');
  const can = useCan('edit-settings');
  // Fields made here show at once, before the editor's own list has re-read them.
  const [made, setMade] = useState<PickerItem[]>([]);
  const [gone, setGone] = useState<Set<string>>(new Set());

  const fromData: PickerItem[] = data.customFields
    .filter((f) => types.includes(f.field_type))
    .map((f) => ({ id: `${idPrefix}${f.id}`, label: f.field_name, hint: f.field_type }));
  const items = [...builtIns.map((b) => ({ ...b, fixed: true })), ...fromData, ...made.filter((m) => !fromData.some((d) => d.id === m.id))].filter((i) => !gone.has(i.id));

  async function create(name: string): Promise<string | null> {
    try {
      const res = await fetch('/api/custom-fields', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, type: createType }) });
      const json = (await res.json().catch(() => ({}))) as { field?: { id: string; field_name: string }; error?: string };
      if (!res.ok || !json.field) {
        toast.error(json.error || t('createFailed'));
        return null;
      }
      const id = `${idPrefix}${json.field.id}`;
      setMade((m) => [...m, { id, label: json.field!.field_name, hint: createType }]);
      data.reload();
      toast.success(t('created', { name: json.field.field_name }));
      return id;
    } catch {
      toast.error(t('createFailed'));
      return null;
    }
  }

  async function remove(id: string): Promise<void> {
    const raw = idPrefix && id.startsWith(idPrefix) ? id.slice(idPrefix.length) : id;
    try {
      const res = await fetch(`/api/custom-fields/${raw}`, { method: 'DELETE' });
      const json = (await res.json().catch(() => ({}))) as { forms?: string[]; error?: string };
      if (!res.ok) {
        toast.error(json.error || t('deleteFailed'));
        return;
      }
      setGone((g) => new Set(g).add(id));
      data.reload();
      toast.success(json.forms && json.forms.length > 0 ? t('deletedUsed', { forms: json.forms.join(', ') }) : t('deleted'));
    } catch {
      toast.error(t('deleteFailed'));
    }
  }

  return (
    <CreatablePicker
      items={items}
      value={value}
      onChange={onChange}
      onCreate={create}
      onDelete={remove}
      placeholder={placeholder}
      noneLabel={noneLabel}
      deleteWarning={t('fieldDeleteWarning')}
      canCreate={can}
      canDelete={can}
      disabled={disabled}
    />
  );
}
