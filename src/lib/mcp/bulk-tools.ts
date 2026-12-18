/**
 * MCP tools for bulk edits and deletes, single-lead changes and replying inside a conversation.
 * Registered per request from the calling key's scopes.
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import type { ApiClient } from './dispatch'
import { DESTRUCTIVE, READ, WRITE, errorResult, has, run } from './helpers'

const row = z.record(z.string(), z.unknown())
const ids = (max: number) => z.array(z.string()).min(1).max(max)
const confirm = z.boolean().describe('Must be true. Confirm with the user first; this cannot be undone.')
const refuse = (what: string) =>
  errorResult(`Refusing: confirm must be true. This permanently deletes ${what}. Ask the user, then call again with confirm=true.`)

export function registerBulkTools(server: McpServer, api: ApiClient, scopes: string[]) {
  if (has(scopes, 'fields:read')) {
    server.registerTool(
      'get_custom_field',
      { title: 'Get custom field', description: 'Read one custom contact field by id.', inputSchema: { id: z.string() }, annotations: { ...READ, title: 'Get custom field' } },
      run(async (a: { id: string }) => api.getCustomField(a.id)),
    )
  }

  if (has(scopes, 'fields:write')) {
    server.registerTool(
      'create_custom_fields',
      {
        title: 'Create several custom fields',
        description: 'Create up to 100 custom contact fields at once. Each item takes the same properties as create_custom_field. Each reports its own result.',
        inputSchema: { fields: z.array(row).min(1).max(100) },
        annotations: { ...WRITE, title: 'Create several custom fields' },
      },
      run(async (a) => api.createCustomFields(a)),
    )
    server.registerTool(
      'update_custom_fields',
      {
        title: 'Update several custom fields',
        description: 'Edit up to 100 custom fields at once. Each item is { id, ...the properties update_custom_field takes }.',
        inputSchema: { fields: z.array(row).min(1).max(100) },
        annotations: { ...WRITE, title: 'Update several custom fields' },
      },
      run(async (a) => api.updateCustomFields(a)),
    )
    server.registerTool(
      'delete_custom_fields',
      {
        title: 'Delete several custom fields',
        description: 'Delete up to 100 custom fields. Fields holding values are archived unless purge is true, which erases the values for good.',
        inputSchema: { ids: ids(100), purge: z.boolean().optional(), confirm },
        annotations: { ...DESTRUCTIVE, title: 'Delete several custom fields' },
      },
      run(async ({ confirm: ok, ...body }) => (ok ? api.deleteCustomFields(body) : refuse('custom fields'))),
    )
  }

  if (has(scopes, 'contacts:write')) {
    server.registerTool(
      'update_contacts',
      {
        title: 'Update several contacts',
        description:
          'Edit up to 500 contacts. Send either contacts: [{ id, ...changes }] or ids with one changes object. Fields are those of update_contact; tags REPLACE the existing tags.',
        inputSchema: { contacts: z.array(row).max(500).optional(), ids: ids(500).optional(), changes: row.optional() },
        annotations: { ...WRITE, title: 'Update several contacts' },
      },
      run(async (a) => api.updateContacts(a)),
    )
  }

  if (has(scopes, 'contacts:delete')) {
    server.registerTool(
      'delete_contact',
      {
        title: 'Delete contact',
        description: 'Permanently delete a contact with their conversations and messages.',
        inputSchema: { id: z.string(), confirm },
        annotations: { ...DESTRUCTIVE, title: 'Delete contact' },
      },
      run(async (a: { id: string; confirm: boolean }) => (a.confirm ? api.deleteContact(a.id) : refuse('the contact and their messages'))),
    )
    server.registerTool(
      'delete_contacts',
      {
        title: 'Delete several contacts',
        description: 'Permanently delete up to 500 contacts, by id, with their conversations and messages.',
        inputSchema: { ids: ids(500), confirm },
        annotations: { ...DESTRUCTIVE, title: 'Delete several contacts' },
      },
      run(async (a: { ids: string[]; confirm: boolean }) =>
        a.confirm ? api.deleteContacts({ ids: a.ids }) : refuse('those contacts and their messages'),
      ),
    )
  }

  if (has(scopes, 'forms:read')) {
    server.registerTool(
      'get_form_submission',
      {
        title: 'Get form submission',
        description: 'Read one lead of a form.',
        inputSchema: { form_id: z.string(), id: z.string() },
        annotations: { ...READ, title: 'Get form submission' },
      },
      run(async (a: { form_id: string; id: string }) => api.getFormSubmission(a.form_id, a.id)),
    )
  }

  if (has(scopes, 'forms:manage')) {
    server.registerTool(
      'update_form_submission',
      {
        title: 'Update form submission',
        description:
          'Edit a lead’s answers (field id to value; does not change the contact), or act on it: spam, release a held lead, or retry its follow-up. Release and retry can message the lead.',
        inputSchema: {
          form_id: z.string(),
          id: z.string(),
          answers: row.optional(),
          action: z.enum(['spam', 'release', 'retry']).optional(),
          block_number: z.boolean().optional().describe('With action "spam": also block the contact.'),
        },
        annotations: { ...WRITE, title: 'Update form submission' },
      },
      run(async ({ form_id, id, ...body }) => api.updateFormSubmission(form_id, id, body)),
    )
    server.registerTool(
      'delete_form_submission',
      {
        title: 'Delete form submission',
        description: 'Delete one lead. The contact stays.',
        inputSchema: { form_id: z.string(), id: z.string(), confirm },
        annotations: { ...DESTRUCTIVE, title: 'Delete form submission' },
      },
      run(async (a: { form_id: string; id: string; confirm: boolean }) =>
        a.confirm ? api.deleteFormSubmission(a.form_id, a.id) : refuse('the lead'),
      ),
    )
    server.registerTool(
      'delete_form_submissions',
      {
        title: 'Delete several form submissions',
        description: 'Delete up to 500 leads of one form. The contacts stay.',
        inputSchema: { form_id: z.string(), ids: ids(500), confirm },
        annotations: { ...DESTRUCTIVE, title: 'Delete several form submissions' },
      },
      run(async (a: { form_id: string; ids: string[]; confirm: boolean }) =>
        a.confirm ? api.deleteFormSubmissions(a.form_id, { ids: a.ids }) : refuse('those leads'),
      ),
    )
  }

  if (has(scopes, 'messages:send')) {
    server.registerTool(
      'reply_to_conversation',
      {
        title: 'Reply in a conversation',
        description:
          'Send a message into an existing conversation: website live chat (text or image) or WhatsApp. This reaches a REAL person; confirm the content with the user first.',
        inputSchema: {
          conversation_id: z.string(),
          type: z.enum(['text', 'template', 'image', 'video', 'document', 'audio']).default('text'),
          text: z.string().optional(),
          media_url: z.string().url().optional(),
          filename: z.string().optional(),
          template: z.object({ name: z.string(), language: z.string(), params: z.array(z.string()).optional() }).optional(),
          reply_to_message_id: z.string().optional(),
        },
        annotations: { ...WRITE, title: 'Reply in a conversation' },
      },
      run(async ({ conversation_id, ...body }) => api.replyToConversation(conversation_id, body)),
    )
  }

  if (has(scopes, 'conversations:write')) {
    server.registerTool(
      'update_conversations',
      {
        title: 'Update several conversations',
        description: 'Close, reopen or assign up to 500 conversations at once.',
        inputSchema: {
          ids: ids(500),
          status: z.enum(['open', 'pending', 'closed']).optional(),
          assigned_agent_id: z.string().nullable().optional(),
        },
        annotations: { ...WRITE, title: 'Update several conversations' },
      },
      run(async (a) => api.updateConversations(a)),
    )
  }
}
