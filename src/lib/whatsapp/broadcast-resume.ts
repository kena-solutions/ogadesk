// ============================================================
// Broadcast resume / retry (issue #472).
//
// The dashboard wizard drives its own send loop from the browser tab
// that started the campaign, so closing the tab abandons the campaign
// mid-flight: the remaining recipients stay 'pending' and the
// broadcast sits in 'sending' forever. This module is the recovery -
// and the same machinery answers the reporter's other two asks,
// "reprocess pending" and "reprocess failed".
//
// It deliberately reuses `deliverBroadcast` rather than growing a
// second fan-out loop: same phone-variant retry, same per-recipient
// stamping, same trigger-owned counts.
//
// What it does NOT do is move the *initial* send server-side. The
// wizard still owns that; this makes an abandoned one recoverable.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js';
import type { Contact } from '@/types';

import { BroadcastError, type BroadcastPlan } from '@/lib/whatsapp/broadcast-core';
import { DELIVERY_LOCK_STALE_MS } from '@/lib/whatsapp/broadcast-delivery-lease';
import { chunk } from '@/lib/supabase/paged-query';
import {
  isTimeBased,
  loadResolveData,
  resolveVariable,
  variableKeys,
  type VariableMapping,
} from '@/lib/broadcasts/params';
import { AmbiguousConnectionError, resolveSendCredentials } from '@/lib/whatsapp/resolve-config';
import { resolveTemplateRow } from '@/lib/whatsapp/template-body';
import { sanitizePhoneForMeta, isValidE164 } from '@/lib/whatsapp/phone-utils';

/** Which recipients a resume pass picks up. */
export type ResumeScope = 'pending' | 'failed' | 'all';

export const RESUME_SCOPES: readonly ResumeScope[] = [
  'pending',
  'failed',
  'all',
];

/**
 * Recipients delivered per resume request. One pass runs inside
 * `after()`, so it is bounded by the host's function timeout - the cap
 * keeps a 5 000-recipient backlog from being one un-completable unit
 * of work. Whatever is left stays 'pending' and the caller is told how
 * many, so the UI can offer Resume again. Matches the public API's
 * per-request recipient cap.
 */
export const RESUME_MAX_PER_REQUEST = 1000;

export const RESUME_MAX_SCAN_PAGES = 25;

function scopeStatuses(scope: ResumeScope): string[] {
  if (scope === 'pending') return ['pending'];
  if (scope === 'failed') return ['failed'];
  return ['pending', 'failed'];
}

/**
 * Take the delivery lock for a broadcast.
 *
 * One conditional UPDATE, so the claim is atomic: a concurrent caller's
 * WHERE no longer matches and it gets `false`. Returns false when the
 * broadcast doesn't exist on this account, too - the caller treats both
 * as "not yours to run".
 */
export async function claimBroadcastDelivery(
  db: SupabaseClient,
  accountId: string,
  broadcastId: string,
  now: Date = new Date()
): Promise<boolean> {
  const staleCutoff = new Date(
    now.getTime() - DELIVERY_LOCK_STALE_MS
  ).toISOString();

  const { data, error } = await db
    .from('broadcasts')
    .update({ delivery_locked_at: now.toISOString(), delivery_lease_until: null })
    .eq('id', broadcastId)
    .eq('account_id', accountId)
    .or(
      `and(or(delivery_locked_at.is.null,delivery_locked_at.lt.${staleCutoff}),or(delivery_lease_until.is.null,delivery_lease_until.lt.${now.toISOString()}))`
    )
    .select('id');

  if (error) {
    console.error('[broadcast-resume] claim failed:', error.message);
    return false;
  }
  return Array.isArray(data) && data.length > 0;
}

/** Release the delivery lock. Best-effort; a stale lock self-expires. */
export async function releaseBroadcastDelivery(
  db: SupabaseClient,
  broadcastId: string
): Promise<void> {
  const { error } = await db
    .from('broadcasts')
    .update({ delivery_locked_at: null })
    .eq('id', broadcastId);
  if (error) {
    console.error('[broadcast-resume] release failed:', error.message);
  }
}

export interface ResumePlan {
  plan: BroadcastPlan;
  /** In-scope recipients left over after the per-request cap. */
  remaining: number;
  /**
   * In-scope rows that can never send because their contact has no
   * usable phone. Stamped 'failed' by {@link planBroadcastResume} so
   * they stop blocking the broadcast's terminal status.
   */
  unsendable: number;
}

interface RecipientRow {
  id: string;
  contact_id: string;
  template_params: unknown;
  contact: { phone?: string | null } | { phone?: string | null }[] | null;
}

/** Supabase renders an embedded to-one join as an object or a 1-array. */
function contactPhone(row: RecipientRow): string | null {
  const c = Array.isArray(row.contact) ? row.contact[0] : row.contact;
  return c?.phone ?? null;
}

/**
 * Build a {@link BroadcastPlan} for the recipients of an existing
 * broadcast that still need sending.
 *
 * Params come off the recipient rows (frozen at plan time by migration
 * 038) rather than being re-resolved from contact data, so a resume
 * sends what the original pass would have sent even if the contact has
 * been edited since. The exception is a value that depends on the clock
 * (a greeting, a countdown): that is worked out again, so a send carried
 * on later does not say "Good morning" at night.
 *
 * Throws {@link BroadcastError}; the route maps it.
 */
export async function planBroadcastResume(
  db: SupabaseClient,
  accountId: string,
  broadcastId: string,
  scope: ResumeScope
): Promise<ResumePlan> {
  const { data: broadcast, error: bcError } = await db
    .from('broadcasts')
    .select('id, template_name, template_language, whatsapp_config_id, header_media_url, template_variables')
    .eq('id', broadcastId)
    .eq('account_id', accountId)
    .maybeSingle();

  if (bcError || !broadcast) {
    throw new BroadcastError('not_found', 'Broadcast not found', 404);
  }

  const statuses = scopeStatuses(scope);
  const sendable: RecipientRow[] = [];
  const unsendable: string[] = [];
  let inScopeCount: number | null = null;
  let scanned = 0;

  for (
    let page = 0;
    page < RESUME_MAX_SCAN_PAGES && sendable.length < RESUME_MAX_PER_REQUEST;
    page++
  ) {
    const from = page * RESUME_MAX_PER_REQUEST;
    const {
      data: rawRows,
      count,
      error: recError,
    } = await db
      .from('broadcast_recipients')
      .select('id, contact_id, template_params, contact:contacts(phone)', { count: 'exact' })
      .eq('broadcast_id', broadcastId)
      .in('status', statuses)
      // Oldest first, so repeated capped passes chew through the backlog
      // in a stable order instead of re-picking the same slice.
      .order('created_at', { ascending: true })
      .order('id', { ascending: true })
      .range(from, from + RESUME_MAX_PER_REQUEST - 1);

    if (recError) {
      console.error('[broadcast-resume] recipient load failed:', recError.message);
      throw new BroadcastError('internal', 'Failed to load recipients', 500);
    }

    const rows = (rawRows ?? []) as RecipientRow[];
    if (page === 0) inScopeCount = count ?? null;
    scanned += rows.length;

    // A recipient whose contact has no usable phone can never send. Stamp
    // it failed now: leaving it 'pending' would keep the broadcast in
    // 'sending' forever, which is the very symptom being fixed.
    for (const row of rows) {
      const sanitized = sanitizePhoneForMeta(contactPhone(row) ?? '');
      if (isValidE164(sanitized)) sendable.push(row);
      else unsendable.push(row.id);
    }

    if (rows.length < RESUME_MAX_PER_REQUEST) break;
  }

  for (const ids of chunk(unsendable)) {
    await db
      .from('broadcast_recipients')
      .update({
        status: 'failed',
        error_message: 'No valid phone number on contact',
      })
      .in('id', ids);
  }

  const slice = sendable.slice(0, RESUME_MAX_PER_REQUEST);
  const unloaded = Math.max(0, (inScopeCount ?? scanned) - scanned);
  const remaining = sendable.length - slice.length + unloaded;

  if (slice.length === 0 && remaining === 0) {
    throw new BroadcastError(
      'nothing_to_resume',
      scope === 'failed'
        ? 'This broadcast has no failed recipients to retry'
        : 'This broadcast has no recipients left to send',
      400
    );
  }

  // The number it was sent from. Broadcasts from before several numbers existed have none stored: use the number
  // that owns the template when it is unambiguous, else the workspace's only number.
  let configId = (broadcast.whatsapp_config_id as string | null) ?? null;
  if (!configId) {
    const { data: tpls } = await db
      .from('message_templates')
      .select('whatsapp_config_id')
      .eq('account_id', accountId)
      .eq('name', broadcast.template_name);
    const ids = [...new Set((tpls ?? []).map((r) => (r as { whatsapp_config_id: string | null }).whatsapp_config_id).filter(Boolean))];
    if (ids.length === 1) configId = ids[0] as string;
  }
  let config: Awaited<ReturnType<typeof resolveSendCredentials>>['config'];
  let accessToken: string;
  try {
    const creds = await resolveSendCredentials(db, accountId, { configId });
    config = creds.config;
    accessToken = creds.accessToken;
  } catch (err) {
    if (err instanceof AmbiguousConnectionError) {
      throw new BroadcastError('ambiguous_connection', err.message, 400);
    }
    throw new BroadcastError(
      'whatsapp_not_configured',
      'WhatsApp not configured. Please set up your WhatsApp integration first.',
      400
    );
  }

  const resolvedTemplate = await resolveTemplateRow(
    db,
    accountId,
    broadcast.template_name,
    broadcast.template_language,
    config.id
  );
  if (resolvedTemplate.malformed) {
    throw new BroadcastError(
      'template_malformed',
      'Template row is malformed locally, run "Sync from Meta" in Settings to repair it before resuming.',
      500
    );
  }

  const freshParams = await timeBasedParams(
    db,
    accountId,
    (broadcast.template_variables as Record<string, VariableMapping> | null) ?? {},
    broadcast.template_language,
    slice
  );

  const plan: BroadcastPlan = {
    broadcastId,
    templateName: broadcast.template_name,
    templateLanguage: resolvedTemplate.language,
    phoneNumberId: config.phone_number_id,
    accessToken,
    templateRow: resolvedTemplate.row,
    planned: slice.map((row) => ({
      recipientRowId: row.id,
      phone: sanitizePhoneForMeta(contactPhone(row) ?? ''),
      params: freshParams(
        row,
        Array.isArray(row.template_params)
          ? row.template_params.filter((p): p is string => typeof p === 'string')
          : []
      ),
    })),
    rejected: 0,
    headerMediaUrl: (broadcast.header_media_url as string | null) ?? null,
  };

  return { plan, remaining, unsendable: unsendable.length };
}

/** Replaces the stored values that depend on the clock with today's. */
async function timeBasedParams(
  db: SupabaseClient,
  accountId: string,
  variables: Record<string, VariableMapping>,
  language: string,
  rows: RecipientRow[]
): Promise<(row: RecipientRow, stored: string[]) => string[]> {
  const stale = variableKeys(variables)
    .map((key, index) => ({ index, mapping: variables[key] }))
    .filter(({ mapping }) => isTimeBased(mapping));
  if (stale.length === 0) return (_row, stored) => stored;

  const data = await loadResolveData(db, {
    accountId,
    contactIds: rows.map((r) => r.contact_id),
    language,
    variables: Object.fromEntries(stale.map((s) => [s.index, s.mapping])),
  });
  return (row, stored) => {
    const params = [...stored];
    for (const { index, mapping } of stale) {
      if (index >= params.length) continue;
      // Only the id matters to the values that change with the clock.
      const value = resolveVariable(mapping, { id: row.contact_id } as Contact, data);
      if (value) params[index] = value;
    }
    return params;
  };
}

/**
 * Put the broadcast back into `sending` for the duration of the pass,
 * so the detail page reads as in-flight rather than as a finished
 * campaign that is quietly still working.
 */
export async function markBroadcastSending(
  db: SupabaseClient,
  broadcastId: string
): Promise<void> {
  await db
    .from('broadcasts')
    .update({ status: 'sending', updated_at: new Date().toISOString() })
    .eq('id', broadcastId);
}
