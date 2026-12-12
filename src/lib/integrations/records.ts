// Integration data (Appointments, Payments) is kept in the workspace's ordinary custom tables, written in "system" mode:
// no plan feature gate and no limits, so tracking works on every plan and never uses up the customer's allowance.
// This module is the only place integration code touches those rows. Everything is best effort: a missing table, a
// plan that cannot store, or a customer who edited a row must never make a booking or a payment link fail.

import type { SupabaseClient } from '@supabase/supabase-js'

import { applyPack } from '@/lib/field-packs/apply'
import type { FieldPack } from '@/lib/field-packs/types'
import { createRecord, deleteRecord, updateRecord, type Ctx, type RecordRow } from '@/lib/custom-fields/server'

export type SystemRow = RecordRow & { account_id: string }

/**
 * custom_fields.user_id is NOT NULL (a legacy column), so system writes need a real user: the workspace owner (else any
 * admin). Cached per account for the life of the isolate.
 */
const owners = new Map<string, string>()
async function ownerOf(db: SupabaseClient, accountId: string): Promise<string | null> {
  const hit = owners.get(accountId)
  if (hit) return hit
  const { data } = await db.from('account_members').select('user_id, account_role').eq('account_id', accountId).in('account_role', ['owner', 'admin']).is('support_session_id', null)
  const rows = (data ?? []) as { user_id: string; account_role: string }[]
  const id = (rows.find((r) => r.account_role === 'owner') ?? rows[0])?.user_id ?? null
  if (id) owners.set(accountId, id)
  return id
}

export async function sysCtx(db: SupabaseClient, accountId: string): Promise<Ctx> {
  return { db, accountId, userId: await ownerOf(db, accountId), role: 'owner', system: true }
}

/** Optional columns dropped if a row is rejected, so a malformed link/phone cannot lose the booking or payment. */
const OPTIONAL = ['contact_phone', 'meet_link', 'event_link', 'checkout_url']

const installed = new Set<string>()

/** Install a pack's tables and fields (idempotent, system mode). False when it could not be installed. */
export async function ensureSystemTable(db: SupabaseClient, accountId: string, pack: FieldPack): Promise<boolean> {
  const key = `${accountId}:${pack.key}`
  if (installed.has(key)) return true
  try {
    const ctx = await sysCtx(db, accountId)
    if (!ctx.userId) {
      console.error(`[records] pack ${pack.key} not installed for ${accountId}: the workspace has no owner or admin to attribute it to`)
      return false
    }
    const res = await applyPack(ctx, pack)
    if (res.errors.length === 0) installed.add(key)
    else console.error(`[records] pack ${pack.key} for ${accountId}:`, res.errors.join('; '))
    return res.errors.length === 0
  } catch (e) {
    console.error(`[records] pack ${pack.key} failed for ${accountId}:`, e instanceof Error ? e.message : e)
    return false
  }
}

/** Install a pack only when its table is missing (a cheap check), for the on-demand path. */
export async function ensureIfMissing(db: SupabaseClient, accountId: string, pack: FieldPack, tableKey: string): Promise<void> {
  if (installed.has(`${accountId}:${pack.key}`)) return
  if (await tableIdOf(db, accountId, tableKey)) {
    installed.add(`${accountId}:${pack.key}`)
    return
  }
  await ensureSystemTable(db, accountId, pack)
}

async function tableIdOf(db: SupabaseClient, accountId: string, tableKey: string): Promise<string | null> {
  const { data } = await db.from('custom_tables').select('id').eq('account_id', accountId).eq('key', tableKey).maybeSingle()
  return (data?.id as string | undefined) ?? null
}

/** One row by its label (e.g. a payment reference) or by a data field (e.g. event_id). */
export async function findRow(db: SupabaseClient, accountId: string, tableKey: string, by: { label: string } | { field: string; value: string }): Promise<SystemRow | null> {
  const tid = await tableIdOf(db, accountId, tableKey)
  if (!tid) return null
  let q = db.from('custom_records').select('id, account_id, table_id, label, data, created_at, updated_at').eq('table_id', tid).eq('account_id', accountId)
  q = 'label' in by ? q.eq('label', by.label) : q.eq(`data->>${by.field}`, by.value)
  const { data } = await q.limit(1)
  return ((data ?? [])[0] as SystemRow | undefined) ?? null
}

/**
 * Add a row. If one already exists for `dedupe` (same event id / payment reference) that row is returned instead of a
 * second one. A missing table is installed first; a rejected optional column is dropped and the row retried.
 */
export async function insertRow(
  db: SupabaseClient,
  accountId: string,
  pack: FieldPack,
  tableKey: string,
  values: Record<string, unknown>,
  dedupe: { label: string } | { field: string; value: string },
): Promise<SystemRow | null> {
  try {
    const existing = await findRow(db, accountId, tableKey, dedupe)
    if (existing) return existing
    const ctx = await sysCtx(db, accountId)
    const attempt = async (v: Record<string, unknown>) => {
      const res = await createRecord(ctx, tableKey, v)
      return res.ok ? ({ ...res.data, account_id: accountId } as SystemRow) : null
    }
    let row = await attempt(values)
    if (!row && !(await tableIdOf(db, accountId, tableKey)) && (await ensureSystemTable(db, accountId, pack))) row = await attempt(values)
    if (!row) row = await attempt(Object.fromEntries(Object.entries(values).filter(([k]) => !OPTIONAL.includes(k))))
    return row
  } catch (e) {
    console.error('[records] insert failed:', e instanceof Error ? e.message : e)
    return null
  }
}

/**
 * Change a row's values. With `onlyIfStatus` this is a compare-and-swap on the row's status: exactly one of two racing
 * callers (the 5-minute poll and the Paystack webhook, or two cron runs) gets `true`; the other gets `false` and must
 * do nothing further. Without it, true means written.
 */
export async function patchRow(db: SupabaseClient, accountId: string, tableKey: string, rowId: string, values: Record<string, unknown>, opts: { onlyIfStatus?: string } = {}): Promise<boolean> {
  try {
    const ctx = await sysCtx(db, accountId)
    const res = await updateRecord(ctx, tableKey, rowId, values, opts)
    if (res.ok) return true
    if (res.status === 409 || opts.onlyIfStatus !== undefined) return false
    // A rejected optional column (e.g. a malformed link) must not lose the update.
    const retry = await updateRecord(ctx, tableKey, rowId, Object.fromEntries(Object.entries(values).filter(([k]) => !OPTIONAL.includes(k))))
    return retry.ok
  } catch (e) {
    console.error('[records] patch failed:', e instanceof Error ? e.message : e)
    return false
  }
}

/** Remove a row. True when it is gone. */
export async function deleteRow(db: SupabaseClient, accountId: string, tableKey: string, rowId: string): Promise<boolean> {
  try {
    const res = await deleteRecord(await sysCtx(db, accountId), tableKey, rowId)
    return res.ok
  } catch (e) {
    console.error('[records] delete failed:', e instanceof Error ? e.message : e)
    return false
  }
}

/** Rows of a pack table (across all workspaces) whose status is one of `statuses`, least recently touched first. */
export async function listActive(db: SupabaseClient, tableKey: string, statuses: string[], limit: number): Promise<SystemRow[]> {
  const { data: tables } = await db.from('custom_tables').select('id').eq('key', tableKey).eq('source', tableKey)
  const ids = (tables ?? []).map((t) => t.id as string)
  if (ids.length === 0) return []
  const { data } = await db
    .from('custom_records')
    .select('id, account_id, table_id, label, data, created_at, updated_at')
    .in('table_id', ids)
    .in('data->>status', statuses)
    .order('updated_at', { ascending: true })
    .limit(limit)
  return (data ?? []) as SystemRow[]
}

/** Rows of one workspace's pack table where a data field equals a value (e.g. all Paid payments of a contact). */
export async function listWhere(db: SupabaseClient, accountId: string, tableKey: string, where: Record<string, string>, limit = 1000): Promise<SystemRow[]> {
  const tid = await tableIdOf(db, accountId, tableKey)
  if (!tid) return []
  let q = db.from('custom_records').select('id, account_id, table_id, label, data, created_at, updated_at').eq('table_id', tid).eq('account_id', accountId)
  for (const [k, v] of Object.entries(where)) q = q.eq(`data->>${k}`, v)
  const { data } = await q.limit(limit)
  return (data ?? []) as SystemRow[]
}

export const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null)
export const num = (v: unknown): number => (typeof v === 'number' ? v : Number(v ?? 0) || 0)
