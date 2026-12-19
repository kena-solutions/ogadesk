import type { PathItems } from '../types'
import { arr, idParam, obj, op, query, ref, str, uuid } from './shared'

const tag = 'Conversations'
const conversation = ref('Conversation')
const id = idParam('id', 'Conversation id.')
const status = { type: 'string', enum: ['open', 'pending', 'closed'] }
const assignee = { type: ['string', 'null'], format: 'uuid', description: 'A team member’s user id (see `GET /team`), or `null` to unassign.' }
const channel = { type: 'string', enum: ['whatsapp', 'web_chat', 'email'] }

export const chatPaths: PathItems = {
  '/conversations': {
    get: op({
      tag, id: 'listConversations', scope: 'conversations:read', summary: 'List conversations', page: true, data: conversation,
      description: 'WhatsApp chats, website live chats (`channel: web_chat`) and email threads (`channel: email`), newest first.',
      params: [query('status', 'Filter by status.', status), query('contact_id', 'Only this contact’s conversations.', uuid), query('channel', '`web_chat` for live chats.', channel)],
    }),
  },
  '/conversations/{id}': {
    get: op({ tag, id: 'getConversation', scope: 'conversations:read', summary: 'Get a conversation', params: [id], data: conversation }),
    patch: op({
      tag, id: 'updateConversation', scope: 'conversations:write', summary: 'Close, reopen or assign', params: [id], data: conversation,
      body: obj({ status, assigned_agent_id: assignee }), example: { status: 'closed' },
    }),
  },
  '/conversations/bulk': {
    patch: op({
      tag, id: 'bulkUpdateConversations', scope: 'conversations:write', summary: 'Bulk close, reopen or assign', data: ref('BulkReply'),
      description: 'Up to 500; the same change is applied to all.',
      body: obj({ ids: arr(uuid), status, assigned_agent_id: assignee }, ['ids']),
      example: { ids: ['2f6a…', '9c1d…'], status: 'closed' },
    }),
  },
}

/** Added to `/conversations/{id}/messages`, whose GET lives with the other message operations. */
export const replyOperation = op({
  tag, id: 'replyToConversation', scope: 'messages:send', summary: 'Reply in a conversation', status: '201', params: [id],
  description:
    'Sends into an existing conversation. Website live chat takes `text` and `image`; WhatsApp takes the same message types as `POST /messages`, with the same 24-hour window rule.',
  body: obj({
    type: { type: 'string', enum: ['text', 'template', 'interactive', 'image', 'video', 'document', 'audio'], default: 'text' },
    text: str, media_url: str, filename: str, template: obj(), interactive_payload: obj(), reply_to_message_id: uuid,
  }),
  example: { type: 'text', text: 'Thanks for waiting. Your order is on the way.' },
  data: obj({ message_id: uuid, whatsapp_message_id: str, status: str, conversation_id: uuid }),
  errors: ['BadRequest', 'Unauthorized', 'PlanLimit', 'Forbidden', 'NotFound', 'RateLimited', 'MetaError'],
})
