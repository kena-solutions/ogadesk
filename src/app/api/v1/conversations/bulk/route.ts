// PATCH /api/v1/conversations/bulk - close, reopen or assign up to 500 conversations (conversations:write).
// Body: { "ids": ["..."], "status"?: open|pending|closed, "assigned_agent_id"?: uuid | null }
import { requireApiKey } from '@/lib/auth/api-context';
import { bulkIds, writeByIds } from '@/lib/api/v1/bulk';
import { conversationPatch } from '@/lib/api/v1/conversation-patch';
import { jsonBody } from '@/lib/api/v1/custom-helpers';
import { ok, fail, toApiErrorResponse } from '@/lib/api/v1/respond';

export async function PATCH(request: Request) {
  try {
    const ctx = await requireApiKey(request, 'conversations:write');
    const body = await jsonBody(request);
    if (!body) return fail('bad_request', 'Request body must be a JSON object', 400);
    const ids = bulkIds(body.ids, 500);
    const patch = await conversationPatch(ctx.supabase, ctx.accountId, body);
    return ok(
      await writeByIds(ids, 'updated', 'Conversation not found', async (chunk) =>
        ctx.supabase.from('conversations').update(patch).eq('account_id', ctx.accountId).in('id', chunk).select('id')
      )
    );
  } catch (err) {
    return toApiErrorResponse(err);
  }
}
