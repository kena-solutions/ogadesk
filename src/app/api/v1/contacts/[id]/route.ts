// ============================================================
// GET   /api/v1/contacts/{id} - read a contact  (scope: contacts:read)
// PATCH /api/v1/contacts/{id} - update a contact (scope: contacts:write)
//
// Both are account-scoped: a contact belonging to another account
// returns 404 (never 403 - don't reveal it exists elsewhere).
// PATCH updates only the fields present in the body; pass `tags` (an
// array of tag names) to replace the contact's tags. `phone` (international,
// with a leading +) sets the number; 409 `phone_in_use` when another
// contact in the account already has it.
// ============================================================

import { setContactBlocked } from '@/lib/contacts/block-write';
import { requireApiKey } from '@/lib/auth/api-context';
import { writeContactCustomFields } from '@/lib/custom-fields/contact-values';
import { ok, fail, toApiErrorResponse } from '@/lib/api/v1/respond';
import { parseInternationalPhone } from '@/lib/whatsapp/phone-utils';
import {
  getContactById,
  setContactTags,
  resolveAuditUserId,
  ContactError,
} from '@/lib/api/v1/contacts';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireApiKey(request, 'contacts:read');
    const { id } = await params;
    const contact = await getContactById(ctx.supabase, ctx.accountId, id);
    if (!contact) return fail('not_found', 'Contact not found', 404);
    return ok(contact);
  } catch (err) {
    return toApiErrorResponse(err);
  }
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireApiKey(request, 'contacts:write');
    const { id } = await params;

    const body = (await request.json().catch(() => null)) as Record<
      string,
      unknown
    > | null;
    if (!body || typeof body !== 'object') {
      return fail('bad_request', 'Request body must be a JSON object', 400);
    }

    // Verify the contact is in this account before mutating anything.
    const existing = await getContactById(ctx.supabase, ctx.accountId, id);
    if (!existing) return fail('not_found', 'Contact not found', 404);

    // Build a partial update from the provided scalar fields. A field
    // is updated only when its key is PRESENT (so omitted fields are
    // untouched); `null` clears it, a string sets it, and any other
    // type is a 400 rather than a silently-ignored no-op.
    const updates: Record<string, unknown> = {};
    for (const field of ['name', 'email', 'company'] as const) {
      if (!(field in body)) continue;
      const value = body[field];
      if (value === null || typeof value === 'string') {
        updates[field] = value;
      } else {
        return fail('bad_request', `'${field}' must be a string or null`, 400);
      }
    }

    if ('phone' in body) {
      const digits = typeof body.phone === 'string' ? parseInternationalPhone(body.phone) : null;
      if (!digits) {
        return fail(
          'bad_request',
          "'phone' must be an international phone number with a leading + and country code (e.g. +14155550123)",
          400
        );
      }
      const { data: taken } = await ctx.supabase
        .from('contacts')
        .select('id')
        .eq('account_id', ctx.accountId)
        .eq('phone_normalized', digits)
        .neq('id', id)
        .limit(1);
      if (taken && taken.length > 0) {
        return fail('phone_in_use', 'Another contact already has this phone number', 409);
      }
      updates.phone = digits;
    }

    if ('blocked' in body) {
      if (typeof body.blocked !== 'boolean') {
        return fail('bad_request', "'blocked' must be true or false", 400);
      }
      await setContactBlocked(ctx.supabase, {
        accountId: ctx.accountId,
        contactId: id,
        blocked: body.blocked,
        reason: 'api',
      });
    }

    if (Object.keys(updates).length > 0) {
      updates.updated_at = new Date().toISOString();
      const { error } = await ctx.supabase
        .from('contacts')
        .update(updates)
        .eq('id', id)
        .eq('account_id', ctx.accountId);
      if (error) {
        console.error('[api/v1/contacts] update error:', error);
        return fail('internal', 'Failed to update contact', 500);
      }
    }

    if (Array.isArray(body.tags)) {
      const auditUserId = await resolveAuditUserId(ctx.supabase, ctx.accountId, ctx.managedBy === "assistant" ? ctx.createdBy : null);
      await setContactTags(
        ctx.supabase,
        ctx.accountId,
        auditUserId,
        id,
        body.tags.filter((t): t is string => typeof t === 'string')
      );
    }

    const cf = await writeContactCustomFields(ctx.supabase, ctx.accountId, id, body.custom_fields);
    if (!cf.ok) return fail('bad_request', cf.error, 400);

    const contact = await getContactById(ctx.supabase, ctx.accountId, id);
    return ok(contact);
  } catch (err) {
    if (err instanceof ContactError) {
      return fail(err.status === 400 ? 'bad_request' : 'internal', err.message, err.status);
    }
    return toApiErrorResponse(err);
  }
}
