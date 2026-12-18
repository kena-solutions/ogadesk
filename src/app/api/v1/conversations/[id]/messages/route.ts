// ============================================================
// GET /api/v1/conversations/{id}/messages - list a conversation's
// messages (scope: messages:read), newest first, keyset-paginated.
// POST reply in the conversation (scope: messages:send): website live chat or WhatsApp,
// with the same message fields as POST /api/v1/messages.
//
// The conversation is verified to belong to the key's account before
// any message is returned - a foreign or unknown id → 404.
// ============================================================

import { requireApiKey } from '@/lib/auth/api-context';
import { ok, okList, fail, toApiErrorResponse } from '@/lib/api/v1/respond';
import {
  parseListParams,
  keysetFilter,
  buildPage,
} from '@/lib/api/v1/pagination';
import { parseSendBody, publicSendMessage } from '@/lib/api/v1/send-body';
import { jsonBody } from '@/lib/api/v1/custom-helpers';
import { isUuid } from '@/lib/api/v1/pagination';
import { assertMessageQuota } from '@/lib/billing/usage';
import { scheduleQuotaCheck } from '@/lib/billing/quota-alerts';
import { resolveConnectionRef } from '@/lib/whatsapp/connection-ref';
import { sendMessageToConversation, SendMessageError } from '@/lib/whatsapp/send-message';
import { serializeMessage } from '@/lib/api/v1/conversations';
import type { Message } from '@/types';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireApiKey(request, 'messages:read');
    const { id } = await params;
    const { limit, cursor } = parseListParams(request);

    // Gate on account ownership of the conversation first.
    const { data: conv } = await ctx.supabase
      .from('conversations')
      .select('id')
      .eq('id', id)
      .eq('account_id', ctx.accountId)
      .maybeSingle();
    if (!conv) return fail('not_found', 'Conversation not found', 404);

    let query = ctx.supabase
      .from('messages')
      .select('*')
      .eq('conversation_id', id)
      .neq('content_type', 'event')
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(limit + 1);

    const kf = keysetFilter(cursor);
    if (kf) query = query.or(kf);

    const { data, error } = await query;
    if (error) {
      console.error('[api/v1/messages] list error:', error);
      return fail('internal', 'Failed to list messages', 500);
    }

    const { items, nextCursor } = buildPage(
      (data ?? []) as Array<{ created_at: string; id: string }>,
      limit
    );
    return okList(
      items.map((m) => serializeMessage(m as unknown as Message)),
      nextCursor
    );
  } catch (err) {
    return toApiErrorResponse(err);
  }
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireApiKey(request, 'messages:send');
    const { id } = await params;
    if (!isUuid(id)) return fail('not_found', 'Conversation not found', 404);
    const body = await jsonBody(request);
    if (!body) return fail('bad_request', 'Request body must be a JSON object', 400);

    const ref = await resolveConnectionRef(ctx.supabase, ctx.accountId, { id: body.whatsapp_config_id, from: body.from });
    if (!ref.ok) return fail(ref.code, ref.message, 400);

    const message = parseSendBody(body);
    if (message.messageType === 'template') await assertMessageQuota(ctx.supabase, ctx.accountId, 1);

    const result = await sendMessageToConversation(ctx.supabase, ctx.accountId, {
      ...message,
      conversationId: id,
      whatsappConfigId: ref.id,
    });
    if (message.messageType === 'template') scheduleQuotaCheck(ctx.accountId);

    return ok(
      { message_id: result.messageId, whatsapp_message_id: result.whatsappMessageId, status: 'sent', conversation_id: id },
      201
    );
  } catch (err) {
    if (err instanceof SendMessageError) return fail(err.code, publicSendMessage(err.message), err.status);
    return toApiErrorResponse(err);
  }
}
