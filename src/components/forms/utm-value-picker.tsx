'use client';

// The workspace's reusable UTM source / medium / campaign values, kept like tags: make one once, reuse it in any link of
// any form, in any combination. Each workspace sees only its own (RLS on utm_values).

import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';

import { useAuth } from '@/hooks/use-auth';
import { useCan } from '@/hooks/use-can';
import { createClient } from '@/lib/supabase/client';
import { cleanUtmValue } from '@/lib/forms/share-links';
import { CreatablePicker } from './creatable-picker';

export type UtmKind = 'source' | 'medium' | 'campaign' | 'term' | 'content';
export interface UtmValueRow {
  id: string;
  kind: UtmKind;
  value: string;
}

export function useUtmValues() {
  const { accountId } = useAuth();
  const t = useTranslations('Forms.share');
  const [rows, setRows] = useState<UtmValueRow[]>([]);

  const load = useCallback(async () => {
    if (!accountId) return;
    const { data } = await createClient().from('utm_values').select('id, kind, value').eq('account_id', accountId).order('value');
    setRows((data ?? []) as UtmValueRow[]);
  }, [accountId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  /** Add a value (or reuse the one that already exists). Resolves to its row id. */
  async function add(kind: UtmKind, raw: string): Promise<string | null> {
    const value = cleanUtmValue(raw);
    if (!value || !accountId) return null;
    const dup = rows.find((r) => r.kind === kind && r.value === value);
    if (dup) return dup.id;
    const { data, error } = await createClient().from('utm_values').insert({ account_id: accountId, kind, value }).select('id, kind, value').single();
    if (error || !data) {
      toast.error(t('valueCreateFailed'));
      return null;
    }
    setRows((r) => [...r, data as UtmValueRow].sort((a, b) => a.value.localeCompare(b.value)));
    return (data as UtmValueRow).id;
  }

  async function remove(id: string): Promise<void> {
    const { error } = await createClient().from('utm_values').delete().eq('id', id);
    if (error) {
      toast.error(t('valueDeleteFailed'));
      return;
    }
    setRows((r) => r.filter((x) => x.id !== id));
  }

  return { rows, add, remove };
}

export function UtmValuePicker({
  kind,
  value,
  onChange,
  library,
  disabled,
}: {
  kind: UtmKind;
  /** The value text stored on the link. */
  value?: string;
  onChange: (value: string | undefined) => void;
  library: ReturnType<typeof useUtmValues>;
  disabled?: boolean;
}) {
  const t = useTranslations('Forms.share');
  const can = useCan('edit-settings');
  const items = library.rows.filter((r) => r.kind === kind).map((r) => ({ id: r.id, label: r.value }));
  const current = items.find((i) => i.label === value)?.id;
  // A value just created is not in `items` yet when the picker reports its id: remember its text so it is applied at once.
  const created = useRef<string | undefined>(undefined);

  return (
    <CreatablePicker
      items={items}
      value={current}
      fallbackLabel={value && !current ? value : undefined}
      onChange={(id) => onChange(id ? items.find((i) => i.id === id)?.label ?? created.current : undefined)}
      onCreate={async (name) => {
        created.current = cleanUtmValue(name);
        return library.add(kind, name);
      }}
      onDelete={library.remove}
      placeholder={t(`pick.${kind}`)}
      noneLabel={t('pick.none')}
      deleteWarning={t('valueDeleteWarning')}
      canCreate={can}
      canDelete={can}
      disabled={disabled}
    />
  );
}
