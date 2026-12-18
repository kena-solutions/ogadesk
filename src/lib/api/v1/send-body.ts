// The message part of a send request, shared by POST /messages (to a phone number) and
// POST /conversations/{id}/messages (into an existing conversation).
import type { InteractiveMessagePayload } from '@/lib/whatsapp/interactive'

export function parseSendBody(body: Record<string, unknown>) {
  const str = (v: unknown) => (typeof v === 'string' ? v : null)
  const template = body.template && typeof body.template === 'object' ? (body.template as Record<string, unknown>) : null
  return {
    messageType: str(body.type) ?? 'text',
    contentText: str(body.text),
    mediaUrl: str(body.media_url),
    filename: str(body.filename),
    templateName: str(template?.name),
    templateLanguage: str(template?.language),
    // `params` as an array -> legacy positional body params; as an object -> structured header/body/button params.
    templateParams: Array.isArray(template?.params)
      ? (template.params as unknown[]).filter((p): p is string => typeof p === 'string')
      : undefined,
    templateMessageParams: template?.params && !Array.isArray(template.params) ? template.params : undefined,
    interactivePayload:
      body.interactive_payload && typeof body.interactive_payload === 'object'
        ? (body.interactive_payload as InteractiveMessagePayload)
        : null,
    replyToMessageId: str(body.reply_to_message_id),
  }
}

/** The send core speaks in internal field names; the public API's are different. */
export function publicSendMessage(message: string): string {
  return message
    .replace(/\bmessage_type\b/g, "'type'")
    .replace(/\bcontent_text\b/g, "'text'")
    .replace(/\btemplate_name\b/g, "'template.name'")
}
