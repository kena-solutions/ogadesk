import { authorizeVisitorIdentity, chatJson, chatPreflight } from '@/lib/chat/http'
import { chatSecret } from '@/lib/chat/secret'
import { signChatToken, VISITOR_TOKEN_TTL_S } from '@/lib/chat/token'
import { checkRateLimit, RATE_LIMITS } from '@/lib/rate-limit'

export function OPTIONS() {
  return chatPreflight()
}

const MAX_CONVERSATIONS = 20

/**
 * The visitor's previous conversations on this widget (newest first), with a preview of each, plus a
 * refreshed token so the history keeps working across visits.
 */
export async function GET(request: Request, { params }: { params: Promise<{ publicId: string }> }) {
  const { publicId } = await params
  const auth = await authorizeVisitorIdentity(request, publicId)
  if (!auth.ok) return auth.res
  const { db, token, form, contactId } = auth.value
  if (!checkRateLimit(`chat-convs:${token.sub}`, RATE_LIMITS.chatConversations).success) {
    return chatJson({ ok: false, error: 'rate_limited' }, 429, { 'Retry-After': '10' })
  }

  const { data, error } = await db
    .from('conversations')
    .select('id, status, created_at')
    .eq('account_id', form.account_id)
    .eq('contact_id', contactId)
    .eq('channel', 'web_chat')
    .order('created_at', { ascending: false })
    .limit(MAX_CONVERSATIONS)
  if (error) return chatJson({ ok: false, error: 'server_error' }, 500)
  const rows = (data as { id: string; status: string | null; created_at: string }[] | null) ?? []

  const conversations = await Promise.all(
    rows.map(async (c) => {
      const { data: last } = await db
        .from('messages')
        .select('content_type, content_text, sender_type, created_at')
        .eq('conversation_id', c.id)
        .neq('content_type', 'event')
        .order('created_at', { ascending: false })
        .limit(1)
      const m = (last as { content_type: string; content_text: string | null; sender_type: string; created_at: string }[] | null)?.[0]
      const preview = m ? (m.content_type === 'image' ? '📷' : (m.content_text ?? '').slice(0, 100)) : ''
      return {
        id: c.id,
        status: c.status === 'closed' ? 'closed' : 'open',
        created_at: c.created_at,
        last_message_at: m?.created_at ?? c.created_at,
        preview,
        last_sender: m ? (m.sender_type === 'customer' ? 'you' : 'team') : null,
      }
    }),
  )

  const refreshed = await signChatToken(
    { cid: token.cid, aid: token.aid, sub: token.sub, role: 'visitor', exp: Math.floor(Date.now() / 1000) + VISITOR_TOKEN_TTL_S },
    await chatSecret(),
  )
  return chatJson({ ok: true, token: refreshed, conversations })
}
