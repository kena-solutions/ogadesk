import { WEBHOOK_EVENTS, WEBHOOK_EVENT_DESCRIPTIONS } from '@/lib/webhooks/events'
import type { OpenApiObject, PathItems } from '../types'
import { verificationPaths } from './verifications'
import { aiPaths } from './ai'
import { chatPaths, replyOperation } from './chats'
import { contactPaths } from './contacts'
import { customFieldPaths } from './custom-fields'
import { formPaths } from './forms'
import { morePaths } from './more'
import { cursorParam, errors, idParam, json, limitParam, listOf, ref, res, wrap } from './shared'

const eventList = WEBHOOK_EVENTS.map((e) => `- \`${e}\`: ${WEBHOOK_EVENT_DESCRIPTIONS[e]}`).join('\n')

export const paths: PathItems = {
  ...verificationPaths,
  ...aiPaths,
  ...contactPaths,
  ...customFieldPaths,
  ...formPaths,
  ...chatPaths,
  ...morePaths,
  '/me': {
    get: {
      tags: ['Account'],
      operationId: 'getMe',
      summary: 'Check your key',
      description: 'Returns the workspace and the scopes of the API key in use. Needs no scope, so it is the easiest way to confirm a key works.',
      responses: {
        '200': {
          description: 'The key is valid.',
          content: json({
            type: 'object',
            properties: {
              data: {
                type: 'object',
                properties: {
                  account: { type: 'object', properties: { id: { type: 'string', format: 'uuid' }, name: { type: 'string' } } },
                  key: { type: 'object', properties: { id: { type: 'string', format: 'uuid' }, scopes: { type: 'array', items: { type: 'string' } } } },
                },
              },
            },
          }),
        },
        ...errors('Unauthorized', 'RateLimited'),
      },
    },
  },
  '/usage': {
    get: {
      tags: ['Account'],
      operationId: 'getUsage',
      summary: 'See your plan and usage',
      description:
        'Your plan, the current allowance period and how much of each limit you have used. Needs a valid key but no scope.',
      responses: {
        '200': { description: 'Usage.', content: json(wrap('Usage')) },
        ...errors('Unauthorized', 'PlanLimit', 'RateLimited'),
      },
    },
  },
  '/plan': {
    get: {
      tags: ['Account'],
      operationId: 'getPlan',
      summary: 'See your plan and limits',
      description:
        'The current plan, every limit with what is used (`near_limit` from 80%, `at_limit` when full), the features included, the items a lower plan archived (`archived_by_plan`, restored automatically on upgrade) and the `upgrade_url`. Needs a valid key but no scope.',
      responses: {
        '200': { description: 'Plan and limits.', content: json({ type: 'object', properties: { data: { type: 'object' } } }) },
        ...errors('Unauthorized', 'PlanLimit', 'RateLimited'),
      },
    },
  },
  '/plans': {
    get: {
      tags: ['Account'],
      operationId: 'listPlans',
      summary: 'List plans',
      description:
        'Public plans with prices, trial days, limits and features. With `limit_key` (and optional `used`) or `feature`, `recommended_plan_id` names the cheapest plan above the current one that fits. Plans are changed in the app (Settings > Billing), not through the API. Needs a valid key but no scope.',
      parameters: [
        { name: 'limit_key', in: 'query', required: false, schema: { type: 'string' }, description: 'A limit key, e.g. `contacts` or `forms_max`.' },
        { name: 'used', in: 'query', required: false, schema: { type: 'integer', minimum: 0 }, description: 'How many are needed, for the recommendation.' },
        { name: 'feature', in: 'query', required: false, schema: { type: 'string' }, description: 'A feature key, e.g. `broadcasts`.' },
      ],
      responses: {
        '200': { description: 'Plans.', content: json({ type: 'object', properties: { data: { type: 'object' } } }) },
        ...errors('Unauthorized', 'BadRequest', 'PlanLimit', 'RateLimited'),
      },
    },
  },
  '/channels': {
    get: {
      tags: ['Workspace'],
      operationId: 'listChannels',
      summary: 'List your WhatsApp numbers',
      description:
        'The WhatsApp numbers connected to the workspace, never their credentials. Use `phone` as the `from` value when sending, creating templates or sending a code. Requires `workspace:read`.',
      responses: {
        '200': {
          description: 'Your numbers.',
          content: json({
            type: 'object',
            properties: {
              data: {
                type: 'object',
                properties: {
                  whatsapp: {
                    type: 'array',
                    items: {
                      type: 'object',
                      properties: {
                        id: { type: 'string', format: 'uuid' },
                        label: { type: ['string', 'null'] },
                        phone: { type: ['string', 'null'], description: 'The number, pass this as `from`.', examples: ['+234 812 721 6323'] },
                        business_name: { type: ['string', 'null'] },
                        status: { type: ['string', 'null'], enum: ['connected', 'disconnected', null] },
                        mode: { type: ['string', 'null'] },
                        connected_at: { type: ['string', 'null'], format: 'date-time' },
                        problem: { type: ['string', 'null'], description: 'Why the number is not working, when it is not.' },
                      },
                    },
                  },
                },
              },
            },
          }),
        },
        ...errors('Unauthorized', 'Forbidden', 'RateLimited'),
      },
    },
  },
  '/workspace': {
    get: {
      tags: ['Workspace'],
      operationId: 'getWorkspace',
      summary: 'Get the workspace',
      description: 'Name, timezone, currency, plan, owner and team size by role. Requires `workspace:read`.',
      responses: { '200': { description: 'The workspace.', content: json({ type: 'object', properties: { data: { type: 'object' } } }) }, ...errors('Unauthorized', 'Forbidden', 'RateLimited') },
    },
    patch: {
      tags: ['Workspace'],
      operationId: 'updateWorkspace',
      summary: 'Rename the workspace or change its timezone',
      description: 'Send `name` (1-80 characters) and/or `timezone` (IANA). Requires `workspace:manage`.',
      requestBody: {
        required: true,
        content: json({ type: 'object', properties: { name: { type: 'string', maxLength: 80 }, timezone: { type: 'string', example: 'Africa/Lagos' } } }),
      },
      responses: { '200': { description: 'Updated.', content: json({ type: 'object', properties: { data: { type: 'object' } } }) }, ...errors('BadRequest', 'Unauthorized', 'Forbidden', 'RateLimited') },
    },
  },
  '/invitations': {
    get: {
      tags: ['Workspace'],
      operationId: 'listInvitations',
      summary: 'List pending invitations',
      description: 'Invitations not yet used and not expired. Requires `workspace:read`.',
      responses: { '200': { description: 'Invitations.', content: json({ type: 'object', properties: { data: { type: 'object' } } }) }, ...errors('Unauthorized', 'Forbidden', 'RateLimited') },
    },
    post: {
      tags: ['Workspace'],
      operationId: 'createInvitation',
      summary: 'Invite a teammate',
      description:
        'Creates a one-time invite link. The `url` is returned only in this response. Members plus pending invitations count toward the plan seat limit (`402 plan_limit`). Requires `workspace:manage`.',
      requestBody: {
        required: true,
        content: json({
          type: 'object',
          properties: {
            role: { type: 'string', enum: ['admin', 'agent', 'viewer'], default: 'agent' },
            label: { type: 'string', maxLength: 80 },
            expires_in_days: { type: 'integer', minimum: 1, maximum: 30 },
          },
        }),
      },
      responses: { '201': { description: 'Created.', content: json({ type: 'object', properties: { data: { type: 'object' } } }) }, ...errors('BadRequest', 'Unauthorized', 'PlanLimit', 'Forbidden', 'RateLimited') },
    },
  },
  '/invitations/{id}': {
    delete: {
      tags: ['Workspace'],
      operationId: 'revokeInvitation',
      summary: 'Revoke an invitation',
      description: 'The link stops working. Requires `workspace:manage`.',
      parameters: [idParam('id', 'Invitation id.')],
      responses: { '200': { description: 'Revoked.', content: json({ type: 'object', properties: { data: { type: 'object' } } }) }, ...errors('Unauthorized', 'Forbidden', 'NotFound', 'RateLimited') },
    },
  },
  '/workspaces': {
    get: {
      tags: ['Workspace'],
      operationId: 'listWorkspaces',
      summary: 'List your workspaces',
      description:
        'Every workspace the person who created the key belongs to, with their role and plan; `this_key` marks the one this key works in. Requires `workspaces:manage` (only on keys created in Settings).',
      responses: { '200': { description: 'Workspaces.', content: json({ type: 'object', properties: { data: { type: 'object' } } }) }, ...errors('Unauthorized', 'Forbidden', 'RateLimited') },
    },
    post: {
      tags: ['Workspace'],
      operationId: 'createWorkspace',
      summary: 'Create a workspace',
      description:
        'Creates a workspace owned by the key creator. The plan workspaces limit applies (`402 plan_limit`). It does not switch their active workspace, and this key cannot act in it: create a key inside the new workspace. Requires `workspaces:manage`.',
      requestBody: { required: true, content: json({ type: 'object', required: ['name'], properties: { name: { type: 'string', maxLength: 80 } } }) },
      responses: { '201': { description: 'Created.', content: json({ type: 'object', properties: { data: { type: 'object' } } }) }, ...errors('BadRequest', 'Unauthorized', 'PlanLimit', 'Forbidden', 'RateLimited') },
    },
  },
  '/messages/bulk': {
    post: {
      tags: ['Messages'],
      operationId: 'sendBulkMessages',
      summary: 'Send an email or SMS to many people',
      description:
        'One **transactional** email or SMS template to up to 100 recipients. For WhatsApp in bulk use `POST /broadcasts`. Requires the `messages:send` scope; 10 calls a minute per key.\n\n' +
        'Each recipient is sent like a single `POST /messages`: the same checks, costs, `message_id` and delivery webhooks. The answer is `200` even when some fail, so read `results`; a failed row has the same `code` a single send would answer with.\n\n' +
        'With an `Idempotency-Key`, repeating the same request (recipients in the same order) sends nothing again to those already sent and retries the failed ones.',
      parameters: [
        { in: 'header', name: 'Idempotency-Key', required: false, schema: { type: 'string', maxLength: 200 }, description: 'One key per batch. Makes retries safe.' },
      ],
      requestBody: {
        required: true,
        content: {
          'application/json': {
            schema: {
              type: 'object',
              required: ['channel', 'template', 'recipients'],
              properties: {
                channel: { type: 'string', enum: ['email', 'sms'] },
                template: {
                  type: 'object',
                  required: ['id'],
                  properties: { id: { type: 'string', format: 'uuid' }, params: { type: 'object', additionalProperties: true, description: 'Values used for every recipient.' } },
                },
                from: { type: 'string', maxLength: 120, description: 'A sender address (email) or sender ID (SMS). Optional.' },
                recipients: {
                  type: 'array',
                  minItems: 1,
                  maxItems: 100,
                  items: {
                    type: 'object',
                    required: ['to'],
                    properties: {
                      to: { type: 'string', description: 'An email address, or a phone number with its country code.' },
                      params: { type: 'object', additionalProperties: true, description: 'This recipient\'s values; they win over `template.params`.' },
                      contact_id: { type: 'string', format: 'uuid', description: 'Needed when the template uses contact details.' },
                    },
                  },
                },
              },
            },
            example: { channel: 'sms', template: { id: '<template id>' }, recipients: [{ to: '+2348012345678', params: { order_id: 'A1042' } }] },
          },
        },
      },
      responses: {
        '200': {
          description: 'One result per recipient.',
          content: json({
            type: 'object',
            properties: {
              data: {
                type: 'object',
                properties: {
                  summary: { type: 'object', additionalProperties: { type: 'integer' }, description: '`total`, then a count for each status that occurred.' },
                  results: {
                    type: 'array',
                    items: {
                      type: 'object',
                      properties: {
                        row: { type: 'integer', description: 'Position in `recipients`, from 1.' },
                        to: { type: 'string' },
                        status: { type: 'string', enum: ['sent', 'unconfirmed', 'duplicate', 'failed'] },
                        message_id: { type: 'string', format: 'uuid' },
                        parts: { type: 'integer' },
                        credits: { type: 'integer' },
                        code: { type: 'string' },
                        error: { type: 'string' },
                      },
                    },
                  },
                },
              },
            },
          }),
        },
        '402': res('PlanLimit'),
        ...errors('BadRequest', 'Unauthorized', 'Forbidden', 'RateLimited'),
      },
    },
  },
  '/messages': {
    post: {
      tags: ['Messages'],
      operationId: 'sendMessage',
      summary: 'Send a message',
      parameters: [
        { in: 'header', name: 'Idempotency-Key', required: false, schema: { type: 'string', maxLength: 200 }, description: 'Makes retries safe: a repeat with the same key returns the first message instead of sending again. Use one key per message.' },
      ],
      description:
        'Sends a WhatsApp message to a phone number. The contact and conversation are created automatically if they do not exist.\n\n' +
        'Outside the 24-hour customer-service window only an approved **template** can be sent. With several WhatsApp numbers, say which one sends with `from`. Requires the `messages:send` scope.\n\n' +
        '**Email and SMS.** Set `channel` to `email` or `sms` and send a **transactional** template by id. Only templates marked Transactional and ready can be sent this way; they ignore marketing unsubscribes and carry no unsubscribe line. An SMS uses SMS credits (refunded when it cannot be sent); an email counts toward the email allowance.\n\n' +
        '- `to`: an email address, or a phone number with its country code.\n' +
        '- `template`: `{ "id": "<template id>", "params": { "<name>": "<value>" } }`. **Every parameter the template declares is required** (`missing_params`); extra ones are ignored.\n' +
        '- `from` (optional): who it comes from. Email: one of your sender addresses or mailbox addresses. SMS: one of the sender IDs offered to you for that country. Leave it out and the first one is used (for SMS, the sender ID chosen on the template, if it can reach that country). One that is not yours is refused with `400 invalid_from`, and the message lists the ones you can use.\n' +
        '- `contact_id` (required only for some templates): when the template uses contact details (name, custom fields and so on), say which saved contact with `contact_id`; their values come from that contact. Missing: `400 missing_contact`. Unknown: `404 contact_not_found`. Templates that only use `params` never need it. `to` is always required and is where the message goes.\n' +
        '- `Idempotency-Key` header: a repeat with the same key answers `200` with `duplicate: true` and sends nothing.\n\n' +
        'The `201` answer carries `data.message_id`, the id the `message.status_updated` webhook sends back with `channel`, `to` and `status` (`delivered`, `failed`, `bounced` or `complained`; no opens or clicks) once the network reports. A `201` with `status` `unconfirmed` means the SMS service did not answer; it may have gone and is never sent twice.\n\n' +
        'Errors for these sends: `bad_request` (400), `missing_params` (400), `missing_contact` (400), `invalid_from` (400), `contact_not_found` (404), `template_not_found` (404), `not_transactional` (409), `template_not_approved` (409), `channel_not_ready` (409), `no_sms_credits` (402), `quota_exceeded` (402), `number_not_supported` (422), `recipient_blocked` (422), `rejected` (422), `provider_error` (502), `unavailable` (503). Branch on `code`.\n\n' +
        'Delivery is asynchronous: a `201` means WhatsApp accepted the message. Track `sent`, `delivered`, `read` and `failed` with the `message.status_updated` webhook or by listing the conversation messages. When WhatsApp is limiting the number, `data.status` is `queued` and it is sent shortly after.',
      requestBody: {
        required: true,
        content: {
          'application/json': {
            schema: ref('SendMessageRequest'),
            examples: {
              text: { summary: 'Text', value: { to: '+2348012345678', type: 'text', text: 'Your order has shipped.' } },
              template: {
                summary: 'Template with variables',
                value: { to: '+2348012345678', type: 'template', template: { name: 'order_update', language: 'en_US', params: ['A123', 'Friday'] } },
              },
              sms: { summary: 'Transactional SMS template', value: { channel: 'sms', from: 'YourBrand', to: '+2348012345678', template: { id: '<template id>', params: { order_id: 'A1042' } } } },
              email: { summary: 'Transactional email template', value: { channel: 'email', from: 'hello@yourdomain.com', to: 'amina@example.com', template: { id: '<template id>', params: { order_id: 'A1042' } } } },
              emailContact: { summary: 'Transactional email that uses contact details', value: { channel: 'email', from: 'hello@yourdomain.com', to: 'amina@example.com', contact_id: '<contact id>', template: { id: '<template id>', params: { order_id: 'A1042' } } } },
              image: { summary: 'Image with caption', value: { to: '+2348012345678', type: 'image', media_url: 'https://example.com/receipt.png', text: 'Your receipt' } },
              buttons: {
                summary: 'Reply buttons',
                value: {
                  to: '+2348012345678',
                  type: 'interactive',
                  interactive_payload: { kind: 'buttons', body: 'Did this solve it?', buttons: [{ id: 'yes', title: 'Yes' }, { id: 'no', title: 'No' }] },
                },
              },
            },
          },
        },
      },
      responses: {
        '201': { description: 'Accepted by WhatsApp (the `data` of a WhatsApp message), or handed to the email or SMS service (`TransactionalSendResponse`).', content: json({ oneOf: [ref('SendMessageResponse'), ref('TransactionalSendResponse')] }) },
        '200': { description: 'Email or SMS: the same `Idempotency-Key` was used before; nothing was sent again.', content: json(ref('TransactionalSendResponse')) },
        '404': { description: 'Email or SMS: the template (`template_not_found`) or the `contact_id` (`contact_not_found`) does not exist in your workspace.', content: json(ref('Error')) },
        '409': { description: 'Email or SMS: the template is not transactional (`not_transactional`) or not ready (`template_not_approved`), or the channel is not set up (`channel_not_ready`).', content: json(ref('Error')) },
        '422': { description: 'Email or SMS: the number is not supported (`number_not_supported`), the contact is blocked (`recipient_blocked`) or the number was refused (`rejected`).', content: json(ref('Error')) },
        '502': { description: 'Email or SMS: the sending service could not take it (`provider_error`). Nothing was charged.', content: json(ref('Error')) },
        '503': { description: 'Email or SMS: not available right now (`unavailable`).', content: json(ref('Error')) },
        '400': { description: 'Invalid input, or no WhatsApp number is connected (`whatsapp_not_configured`). For email and SMS also `missing_params`, `missing_contact` and `invalid_from`.', content: json(ref('Error')) },
        '402': res('PlanLimit'),
        ...errors('Unauthorized', 'Forbidden', 'RateLimited', 'MetaError'),
      },
    },
  },
  '/conversations/{id}/messages': {
    get: {
      tags: ['Messages'],
      operationId: 'listConversationMessages',
      summary: 'List messages in a conversation',
      description: 'Newest first. Use it to read the delivery `status` of messages you sent. Requires the `messages:read` scope.',
      parameters: [idParam('id', 'Conversation id (`conversation_id` from the send response).'), limitParam, cursorParam],
      responses: {
        '200': { description: 'A page of messages.', content: json(listOf('Message')) },
        ...errors('Unauthorized', 'Forbidden', 'NotFound', 'RateLimited'),
      },
    },
    post: replyOperation,
  },
  '/templates': {
    get: {
      tags: ['Templates'],
      operationId: 'listTemplates',
      summary: 'List templates',
      description: 'Message templates and their Meta approval status. With `channel=email` or `channel=sms`, returns `{ templates, senders }`: the ready transactional templates `POST /messages` can send, with their parameter names and whether they need `contact_id`. Requires the `templates:read` scope.',
      parameters: [
        { name: 'channel', in: 'query', required: false, description: 'whatsapp (default), email or sms.', schema: { type: 'string', enum: ['whatsapp', 'email', 'sms'] } },
        limitParam,
        cursorParam,
        {
          name: 'status',
          in: 'query',
          description: 'Filter by approval status.',
          schema: { type: 'string', enum: ['APPROVED', 'PENDING', 'REJECTED', 'DRAFT', 'PAUSED', 'DISABLED'] },
        },
        {
          name: 'from',
          in: 'query',
          description: 'Only templates on this WhatsApp number (international format, e.g. `+2348127216323`). Templates are per number.',
          schema: { type: 'string' },
        },
        {
          name: 'whatsapp_config_id',
          in: 'query',
          description: 'Alternative to `from`: the number\'s `id` from `GET /channels`.',
          schema: { type: 'string', format: 'uuid' },
        },
      ],
      responses: {
        '200': { description: 'A page of templates.', content: json(listOf('Template')) },
        ...errors('Unauthorized', 'Forbidden', 'RateLimited'),
      },
    },
    post: {
      tags: ['Templates'],
      operationId: 'createTemplate',
      summary: 'Create a template',
      description:
        "Creates a template and submits it to Meta for review (usually answered within 24 hours). The workspace needs a connected WhatsApp number; with several numbers pass `from` (the number, e.g. `+2348127216323`) to say which one. Templates belong to a single number: approval is per number. Requires the `templates:write` scope.",
      requestBody: { required: true, content: json(ref('CreateTemplateRequest')) },
      responses: {
        '201': { description: 'Saved and submitted. Check `status`.', content: json(wrap('Template')) },
        ...errors('BadRequest', 'Unauthorized', 'Forbidden', 'Conflict', 'RateLimited', 'MetaError'),
      },
    },
  },
  '/webhooks': {
    get: {
      tags: ['Webhooks'],
      operationId: 'listWebhooks',
      summary: 'List webhook endpoints',
      description: 'Requires the `webhooks:manage` scope. The signing secret is never returned here.',
      responses: {
        '200': { description: 'Your endpoints.', content: json(listOf('WebhookEndpoint')) },
        ...errors('Unauthorized', 'Forbidden', 'RateLimited'),
      },
    },
    post: {
      tags: ['Webhooks'],
      operationId: 'createWebhook',
      summary: 'Register a webhook endpoint',
      description:
        'The URL must be `https`. The response includes the signing `secret` (`whsec_…`) **once**; store it to verify deliveries. Requires the `webhooks:manage` scope.\n\nEvents:\n' +
        eventList,
      requestBody: {
        required: true,
        content: json({
          type: 'object',
          required: ['url', 'events'],
          properties: {
            url: { type: 'string', format: 'uri', examples: ['https://example.com/hooks/ogadesk'] },
            events: { type: 'array', minItems: 1, items: { type: 'string', enum: [...WEBHOOK_EVENTS] } },
          },
        }),
      },
      responses: {
        '201': {
          description: 'Created.',
          content: json({
            type: 'object',
            properties: {
              data: {
                allOf: [ref('WebhookEndpoint'), { type: 'object', properties: { secret: { type: 'string', description: 'Shown only now.' } } }],
              },
            },
          }),
        },
        ...errors('BadRequest', 'Unauthorized', 'Forbidden', 'RateLimited'),
      },
    },
  },
  '/webhooks/{id}': {
    get: {
      tags: ['Webhooks'],
      operationId: 'getWebhook',
      summary: 'Get a webhook endpoint',
      parameters: [idParam('id', 'Webhook endpoint id.')],
      responses: {
        '200': { description: 'The endpoint.', content: json(wrap('WebhookEndpoint')) },
        ...errors('Unauthorized', 'Forbidden', 'NotFound', 'RateLimited'),
      },
    },
    patch: {
      tags: ['Webhooks'],
      operationId: 'updateWebhook',
      summary: 'Update a webhook endpoint',
      description: 'Send any of `url`, `events`, `is_active`. Setting `is_active` to `true` re-enables an endpoint that was disabled after repeated failures and resets its failure count.',
      parameters: [idParam('id', 'Webhook endpoint id.')],
      requestBody: {
        required: true,
        content: json({
          type: 'object',
          properties: {
            url: { type: 'string', format: 'uri' },
            events: { type: 'array', minItems: 1, items: { type: 'string', enum: [...WEBHOOK_EVENTS] } },
            is_active: { type: 'boolean' },
          },
        }),
      },
      responses: {
        '200': { description: 'Updated.', content: json(wrap('WebhookEndpoint')) },
        ...errors('BadRequest', 'Unauthorized', 'Forbidden', 'NotFound', 'RateLimited'),
      },
    },
    delete: {
      tags: ['Webhooks'],
      operationId: 'deleteWebhook',
      summary: 'Delete a webhook endpoint',
      parameters: [idParam('id', 'Webhook endpoint id.')],
      responses: {
        '200': {
          description: 'Deleted.',
          content: json({
            type: 'object',
            properties: { data: { type: 'object', properties: { id: { type: 'string', format: 'uuid' }, deleted: { type: 'boolean' } } } },
          }),
        },
        ...errors('Unauthorized', 'Forbidden', 'NotFound', 'RateLimited'),
      },
    },
  },
}
