// Editing one contact: shared by PATCH /contacts/{id} and PATCH /contacts/bulk.
import type { SupabaseClient } from '@supabase/supabase-js';

import { getContactById, resolveAuditUserId, setContactTags } from '@/lib/api/v1/contacts';
import { setContactBlocked } from '@/lib/contacts/block-write';
import { writeContactCustomFields } from '@/lib/custom-fields/contact-values';
import { parseInternationalPhone } from '@/lib/whatsapp/phone-utils';

export type ContactUpdateResult =
  | { ok: true }
  | { ok: false; code: string; message: string; status: number };

/**
 * The partial update behind `PATCH /contacts/{id}` and `PATCH /contacts/bulk`. A field changes only when its
 * key is present: `null` clears it, a string sets it, any other type is a 400. `tags` replaces the tags.
 */
export async function updateContact(
  db: SupabaseClient,
  accountId: string,
  actingUserId: string | null,
  id: string,
  body: Record<string, unknown>
): Promise<ContactUpdateResult> {
  const no = (code: string, message: string, status: number) => ({ ok: false as const, code, message, status });

  // Verify the contact is in this account before mutating anything.
  const existing = await getContactById(db, accountId, id);
  if (!existing) return no('not_found', 'Contact not found', 404);

  const updates: Record<string, unknown> = {};
  for (const field of ['name', 'email', 'company'] as const) {
    if (!(field in body)) continue;
    const value = body[field];
    if (value === null || typeof value === 'string') updates[field] = value;
    else return no('bad_request', `'${field}' must be a string or null`, 400);
  }

  if ('phone' in body) {
    const digits = typeof body.phone === 'string' ? parseInternationalPhone(body.phone) : null;
    if (!digits) {
      return no('bad_request', "'phone' must be an international phone number with a leading + and country code (e.g. +14155550123)", 400);
    }
    const { data: taken } = await db
      .from('contacts')
      .select('id')
      .eq('account_id', accountId)
      .eq('phone_normalized', digits)
      .neq('id', id)
      .limit(1);
    if (taken && taken.length > 0) return no('phone_in_use', 'Another contact already has this phone number', 409);
    updates.phone = digits;
  }

  if ('blocked' in body) {
    if (typeof body.blocked !== 'boolean') return no('bad_request', "'blocked' must be true or false", 400);
    await setContactBlocked(db, { accountId, contactId: id, blocked: body.blocked, reason: 'api' });
  }

  if (Object.keys(updates).length > 0) {
    updates.updated_at = new Date().toISOString();
    const { error } = await db.from('contacts').update(updates).eq('id', id).eq('account_id', accountId);
    if (error) {
      console.error('[api/v1/contacts] update error:', error);
      return no('internal', 'Failed to update contact', 500);
    }
  }

  if (Array.isArray(body.tags)) {
    const auditUserId = await resolveAuditUserId(db, accountId, actingUserId);
    await setContactTags(db, accountId, auditUserId, id, body.tags.filter((t): t is string => typeof t === 'string'));
  }

  const cf = await writeContactCustomFields(db, accountId, id, body.custom_fields);
  if (!cf.ok) return no('bad_request', cf.error, 400);
  return { ok: true };
}

