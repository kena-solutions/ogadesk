// ============================================================
// POST /api/v1/messages - send a WhatsApp message via the public API.
//
// The headline public endpoint (issue #245). Unlike the dashboard's
// `/api/whatsapp/send` (which takes an internal `conversation_id`),
// this takes a phone number - what an external automation actually
// has - resolves-or-creates the contact + conversation, then runs the
// same shared send core.
//
// Auth: API key with the `messages:send` scope. Account context (and
// the service-role client) come from `requireApiKey`.
//
// Send an `Idempotency-Key` header to make retries safe: the same key returns the first message
// instead of sending again. `status` is 'queued' when the provider is busy and it will go out shortly.
//
// Body:
//   {
//     "to": "+14155550123",                 // required, E.164
//     "type": "text",                        // text|template|image|video|document|audio (default: text)
//     "text": "Hello!",                      // text body, or media caption
//     "media_url": "https://…/file.pdf",     // required for image/video/document/audio
//     "filename": "invoice.pdf",             // optional, document filename
//     "template": {                          // required when type=template
//       "name": "order_update",
//       "language": "en_US",
//       "params": ["A123"] | { "body": [...] }   // array = positional body; object = structured
//     },
//     "reply_to_message_id": "<uuid>",       // optional, must be in the same conversation
//     "channel": "whatsapp",                // whatsapp (default) | email | sms. email and sms send a transactional
//                                          // template: { "to": "<email or +number>", "channel": "sms",
//                                          //   "template": { "id": "<uuid>", "params": { "order_id": "A123" } } }
//     "from": "+2348127216323",             // optional. WhatsApp: the number to send from (needed with several numbers).
//                                          // email: one of your sender addresses; sms: one of the sender IDs offered.
//                                          // Left out, email uses the first one and sms the template's, else the first. A wrong one is 400 invalid_from.
//     "whatsapp_config_id": "<uuid>",       // optional alternative to `from`
//     "contact_id": "<uuid>",               // email and sms: required when the template uses contact details (name, custom fields…);
//                                          // otherwise 400 missing_contact, or 404 contact_not_found for an unknown id.
//     "name": "Jane Doe"                     // optional, names a newly-created contact
//   }
//
// Response (201):
//   { "data": { "message_id", "whatsapp_message_id", "conversation_id",
//               "contact_id", "contact_created" } }
// ============================================================

import { after } from 'next/server';

import { requireApiKey } from '@/lib/auth/api-context';
import { ok, fail, toApiErrorResponse } from '@/lib/api/v1/respond';
import { resolveConversationByPhone } from '@/lib/whatsapp/resolve-conversation';
import {
  sendMessageToConversation,
  validateSendMessageParams,
  SendMessageError,
} from '@/lib/whatsapp/send-message';
import { parseSendBody, publicSendMessage } from '@/lib/api/v1/send-body';
import { dispatchWebhookEvent } from '@/lib/webhooks/deliver';
import { isUuid } from '@/lib/api/v1/pagination';
import { resolveConnectionRef } from '@/lib/whatsapp/connection-ref';
import { assertMessageQuota } from '@/lib/billing/usage';
import { scheduleQuotaCheck } from '@/lib/billing/quota-alerts';
import { sendTransactionalEmail, sendTransactionalSms, TransactionalError } from '@/lib/templates/transactional';

/** The `Idempotency-Key` header, kept apart from the keys the app makes itself. */
function apiIdempotencyKey(request: Request): string | undefined {
  const key = request.headers.get('idempotency-key')?.trim();
  if (!key) return undefined;
  if (key.length > 200) throw new SendMessageError('bad_request', 'Idempotency-Key is limited to 200 characters', 400);
  return `api:${key}`;
}

export async function POST(request: Request) {
  try {
    const ctx = await requireApiKey(request, 'messages:send');

    const body = (await request.json().catch(() => null)) as Record<
      string,
      unknown
    > | null;
    if (!body || typeof body !== 'object') {
      return fail('bad_request', 'Request body must be a JSON object', 400);
    }

    const to = typeof body.to === 'string' ? body.to.trim() : '';
    if (!to) {
      return fail('bad_request', "'to' is required", 400);
    }

    // An email or text from a transactional template, with the caller's own parameter values.
    if (body.channel !== undefined && body.channel !== 'whatsapp') {
      if (body.channel !== 'email' && body.channel !== 'sms') return fail('bad_request', "'channel' must be whatsapp, email or sms", 400);
      const send = body.channel === 'email' ? sendTransactionalEmail : sendTransactionalSms;
      const key = request.headers.get('idempotency-key')?.trim();
      if (key && key.length > 200) return fail('bad_request', 'Idempotency-Key is limited to 200 characters', 400);
      try {
        if (body.from !== undefined && (typeof body.from !== 'string' || body.from.length > 120)) return fail('bad_request', "'from' must be a text of at most 120 characters", 400);
        if (body.contact_id !== undefined && typeof body.contact_id !== 'string') return fail('bad_request', "'contact_id' must be a contact id", 400);
        const result = await send(ctx.supabase, ctx.accountId, { to, template: body.template, from: typeof body.from === 'string' ? body.from : undefined, contactId: typeof body.contact_id === 'string' ? body.contact_id : undefined, idempotencyKey: key || undefined });
        return ok(result, result.duplicate ? 200 : 201);
      } catch (err) {
        if (err instanceof TransactionalError) return fail(err.code, err.message, err.status);
        throw err;
      }
    }

    const message = parseSendBody(body);
    const type = message.messageType;

    // The sending number: `from` (+international) or `whatsapp_config_id`, both optional.
    const ref = await resolveConnectionRef(ctx.supabase, ctx.accountId, {
      id: body.whatsapp_config_id,
      from: body.from,
    });
    if (!ref.ok) return fail(ref.code, ref.message, 400);
    const whatsappConfigId = ref.id;

    // Validate the message shape BEFORE resolveConversationByPhone finds-or-creates a contact + conversation,
    // so a bad payload 400s without leaving an orphan contact/conversation behind.
    validateSendMessageParams(message);

    // Template messages are what WhatsApp bills, so they use the plan's
    // monthly allowance (free-form replies inside the 24h window do not).
    if (type === 'template') {
      await assertMessageQuota(ctx.supabase, ctx.accountId, 1);
    }

    // Find-or-create the conversation for this phone, then send. Both
    // steps share `SendMessageError`, so one catch maps the whole
    // pipeline to the envelope.
    const resolved = await resolveConversationByPhone(
      ctx.supabase,
      ctx.accountId,
      to,
      typeof body.name === 'string' ? body.name : null,
      { whatsappConfigId }
    );

    if (resolved.conversationCreated) {
      after(() =>
        dispatchWebhookEvent(ctx.supabase, ctx.accountId, 'conversation.created', {
          conversation_id: resolved.conversationId,
          contact_id: resolved.contactId,
        })
      );
    }

    const result = await sendMessageToConversation(
      ctx.supabase,
      ctx.accountId,
      {
        ...message,
        conversationId: resolved.conversationId,
        whatsappConfigId,
        idempotencyKey: apiIdempotencyKey(request),
      }
    );

    if (type === 'template') scheduleQuotaCheck(ctx.accountId);

    return ok(
      {
        message_id: result.messageId,
        whatsapp_message_id: result.whatsappMessageId,
        status: result.queued ? 'queued' : 'sent',
        conversation_id: resolved.conversationId,
        contact_id: resolved.contactId,
        contact_created: resolved.contactCreated,
      },
      201
    );
  } catch (err) {
    if (err instanceof SendMessageError) {
      return fail(err.code, publicSendMessage(err.message), err.status);
    }
    return toApiErrorResponse(err);
  }
}
