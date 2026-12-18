// DELETE /api/v1/forms/{id}/submissions/bulk - delete up to 500 leads of a form (forms:manage).
// Body: { "ids": ["..."] }. The contacts stay.
import { requireApiKey } from '@/lib/auth/api-context';
import { bulkIds, writeByIds } from '@/lib/api/v1/bulk';
import { jsonBody } from '@/lib/api/v1/custom-helpers';
import { isUuid } from '@/lib/api/v1/pagination';
import { ok, fail, toApiErrorResponse } from '@/lib/api/v1/respond';

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await requireApiKey(request, 'forms:manage');
    const { id } = await params;
    const body = await jsonBody(request);
    if (!body) return fail('bad_request', 'Request body must be a JSON object', 400);
    const ids = bulkIds(body.ids, 500);
    const { data: form } = isUuid(id)
      ? await ctx.supabase.from('forms').select('id').eq('id', id).eq('account_id', ctx.accountId).maybeSingle()
      : { data: null };
    if (!form) return fail('not_found', 'Form not found', 404);
    return ok(
      await writeByIds(ids, 'deleted', 'Submission not found', async (chunk) =>
        ctx.supabase.from('form_submissions').delete().eq('account_id', ctx.accountId).eq('form_id', id).in('id', chunk).select('id')
      )
    );
  } catch (err) {
    return toApiErrorResponse(err);
  }
}
