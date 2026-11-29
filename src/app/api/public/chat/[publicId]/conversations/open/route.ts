import { z } from 'zod'

import { authorizeVisitorIdentity, chatJson, chatPreflight } from '@/lib/chat/http'
import { CHAT_MESSAGE_COLUMNS, loadSenderNames, toChatMessageView, type ChatMessageRow } from '@/lib/chat/message-view'
import { chatSecret } from '@/lib/chat/secret'
import { signChatToken, VISITOR_TOKEN_TTL_S } from '@/lib/chat/token'
import { checkRateLimit, RATE_LIMITS } from '@/lib/rate-limit'

export function OPTIONS() {
  return chatPreflight()
}

const bodySchema = z.object({ conversationId: z.string().uuid() }).strict()

/** Switch to one of the visitor's own previous conversations: returns a token for it and its recent messages. */
export async function POST(request: Request, { params }: { params: Promise<{ publicId: string }> }) {
  const { publicId } = await params
  const auth = await authorizeVisitorIdentity(request, publicId)
  if (!auth.ok) return auth.res
  const { db, token, form, contactId } = auth.value
  if (!checkRateLimit(`chat-convs:${token.sub}`, RATE_LIMITS.chatConversations).success) {
    return chatJson({ ok: false, error: 'rate_limited' }, 429, { 'Retry-After': '10' })
  }

  const parsed = bodySchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return chatJson({ ok: false, error: 'invalid' }, 400)

  // Only the visitor's own web-chat conversations on this account.
  const { data: conv } = await db
    .from('conversations')
    .select('id')
    .eq('id', parsed.data.conversationId)
    .eq('account_id', form.account_id)
    .eq('contact_id', contactId)
    .eq('channel', 'web_chat')
    .maybeSingle()
  if (!conv) return chatJson({ ok: false, error: 'not_found' }, 404)

  const { data: rows } = await db.from('messages').select(CHAT_MESSAGE_COLUMNS).eq('conversation_id', parsed.data.conversationId).order('created_at', { ascending: false }).limit(50)
  const history = ((rows as ChatMessageRow[] | null) ?? []).reverse()
  const names = await loadSenderNames(db, form.account_id, history)
  const newToken = await signChatToken(
    { cid: parsed.data.conversationId, aid: form.account_id, sub: token.sub, role: 'visitor', exp: Math.floor(Date.now() / 1000) + VISITOR_TOKEN_TTL_S },
    await chatSecret(),
  )
  return chatJson({
    ok: true,
    token: newToken,
    conversationId: parsed.data.conversationId,
    messages: history.map((r) => toChatMessageView(r, r.sender_id ? names.get(r.sender_id) : null)),
  })
}
