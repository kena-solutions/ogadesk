// ============================================================
// GET   /api/v1/contacts/{id} - read a contact  (scope: contacts:read)
// PATCH /api/v1/contacts/{id} - update a contact (scope: contacts:write)
// DELETE /api/v1/contacts/{id} - permanently delete a contact (scope: contacts:delete)
//
// Both are account-scoped: a contact belonging to another account
// returns 404 (never 403 - don't reveal it exists elsewhere).
// PATCH updates only the fields present in the body; pass `tags` (an
// array of tag names) to replace the contact's tags. `phone` (international,
// with a leading +) sets the number; 409 `phone_in_use` when another
// contact in the account already has it.
// ============================================================

import { requireApiKey } from '@/lib/auth/api-context';
import { ok, fail, toApiErrorResponse } from '@/lib/api/v1/respond';
import { isUuid } from '@/lib/api/v1/pagination';
import { getContactById, ContactError } from '@/lib/api/v1/contacts';
import { updateContact } from '@/lib/api/v1/contact-update';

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

    const out = await updateContact(ctx.supabase, ctx.accountId, ctx.managedBy === "assistant" ? ctx.createdBy : null, id, body);
    if (!out.ok) return fail(out.code, out.message, out.status);

    const contact = await getContactById(ctx.supabase, ctx.accountId, id);
    return ok(contact);
  } catch (err) {
    if (err instanceof ContactError) {
      return fail(err.status === 400 ? 'bad_request' : 'internal', err.message, err.status);
    }
    return toApiErrorResponse(err);
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireApiKey(request, 'contacts:delete');
    const { id } = await params;
    if (!isUuid(id)) return fail('not_found', 'Contact not found', 404);
    // The same delete the Contacts page does: conversations and messages go with the contact.
    const { data, error } = await ctx.supabase
      .from('contacts')
      .delete()
      .eq('id', id)
      .eq('account_id', ctx.accountId)
      .select('id');
    if (error) {
      console.error('[api/v1/contacts] delete error:', error);
      return fail('internal', 'Failed to delete contact', 500);
    }
    if (!data || data.length === 0) return fail('not_found', 'Contact not found', 404);
    return ok({ deleted: true });
  } catch (err) {
    return toApiErrorResponse(err);
  }
}
