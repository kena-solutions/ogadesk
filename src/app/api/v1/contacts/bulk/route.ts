// PATCH  /api/v1/contacts/bulk - edit up to 500 contacts (scope: contacts:write)
//        { "contacts": [{ "id": "...", "name": "..." }] }  each contact its own changes, or
//        { "ids": ["..."], "changes": { "company": "Acme" } }  the same changes to all
// DELETE /api/v1/contacts/bulk - permanently delete up to 500 contacts (scope: contacts:delete)
//        { "ids": ["..."] }   explicit ids only, never "everything matching a filter"
import { requireApiKey } from '@/lib/auth/api-context';
import { bulkIds, bulkList, BulkItemError, runBulk, writeByIds } from '@/lib/api/v1/bulk';
import { updateContact } from '@/lib/api/v1/contact-update';
import { resolveAuditUserId } from '@/lib/api/v1/contacts';
import { resolveImportTagIds } from '@/lib/contacts/resolve-import-tags';
import { jsonBody } from '@/lib/api/v1/custom-helpers';
import { isUuid } from '@/lib/api/v1/pagination';
import { ok, fail, toApiErrorResponse } from '@/lib/api/v1/respond';

export const maxDuration = 60;
const MAX = 500;

export async function PATCH(request: Request) {
  try {
    const ctx = await requireApiKey(request, 'contacts:write');
    const body = await jsonBody(request);
    if (!body) return fail('bad_request', 'Request body must be a JSON object', 400);
    if ((body.contacts === undefined) === (body.ids === undefined)) {
      return fail('bad_request', "Send either 'contacts', or 'ids' with 'changes'", 400);
    }

    let items: unknown[];
    if (body.contacts !== undefined) {
      items = bulkList(body.contacts, 'contacts', MAX);
    } else {
      const changes = body.changes;
      if (!changes || typeof changes !== 'object' || Array.isArray(changes) || Object.keys(changes).length === 0) {
        return fail('bad_request', "'changes' must be an object with at least one field", 400);
      }
      items = bulkIds(body.ids, MAX).map((id) => ({ ...changes, id }));
    }

    const actingUserId = ctx.managedBy === 'assistant' ? ctx.createdBy : null;
    // Create any new tags once, up front: items run in parallel and would otherwise each try to create them.
    const tagNames = items.flatMap((item) => {
      const tags = (item as { tags?: unknown } | null)?.tags;
      return Array.isArray(tags) ? tags.filter((t): t is string => typeof t === 'string') : [];
    });
    if (tagNames.length > 0) {
      const userId = await resolveAuditUserId(ctx.supabase, ctx.accountId, actingUserId);
      await resolveImportTagIds(ctx.supabase, { accountId: ctx.accountId, userId, tagNames, canCreateTags: true });
    }
    return ok(
      await runBulk(items, async (item) => {
        const patch = item as Record<string, unknown> | null;
        const id = patch?.id;
        if (!patch || typeof id !== 'string' || !isUuid(id)) throw new BulkItemError("'id' must be a contact id (UUID)");
        const out = await updateContact(ctx.supabase, ctx.accountId, actingUserId, id, patch);
        if (!out.ok) throw new BulkItemError(out.message);
        return { id, status: 'updated' };
      })
    );
  } catch (err) {
    return toApiErrorResponse(err);
  }
}

export async function DELETE(request: Request) {
  try {
    const ctx = await requireApiKey(request, 'contacts:delete');
    const body = await jsonBody(request);
    if (!body) return fail('bad_request', 'Request body must be a JSON object', 400);
    return ok(
      await writeByIds(bulkIds(body.ids, MAX), 'deleted', 'Contact not found', async (chunk) =>
        ctx.supabase.from('contacts').delete().eq('account_id', ctx.accountId).in('id', chunk).select('id')
      )
    );
  } catch (err) {
    return toApiErrorResponse(err);
  }
}
