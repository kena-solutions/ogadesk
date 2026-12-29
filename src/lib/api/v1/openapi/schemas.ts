import { TEMPLATE_LIMITS } from '@/lib/whatsapp/template-validators'
import type { OpenApiObject } from './types'

const uuid = { type: 'string', format: 'uuid' }
// Which WhatsApp number sends. Named by the number itself so integrators never handle internal ids.
const FROM_NUMBER = {
  type: 'string',
  description:
    'The WhatsApp number to send from, in international format with a leading `+`. Required when the workspace has more than one number; list them with `GET /channels` (the `phone` field). Optional with a single number.',
  examples: ['+2348127216323'],
}
const FROM_NUMBER_TEMPLATE = {
  ...FROM_NUMBER,
  description:
    'The WhatsApp number to create the template on (templates belong to one number). Required when the workspace has more than one number; see `GET /channels`.',
}
const ts = { type: 'string', format: 'date-time' }

// Shared building blocks used by every path module.
export const schemas: Record<string, OpenApiObject> = {
  Error: {
    type: 'object',
    required: ['error'],
    properties: {
      error: {
        type: 'object',
        required: ['code', 'message'],
        properties: {
          code: {
            type: 'string',
            description: 'Stable machine-readable code. Branch on this, not on `message`.',
            examples: ['bad_request'],
          },
          message: { type: 'string', description: 'Human-readable explanation. May be reworded.' },
        },
      },
    },
  },
  PageMeta: {
    type: 'object',
    properties: {
      next_cursor: {
        type: ['string', 'null'],
        description: 'Pass as `cursor` to fetch the next page. `null` means no more results.',
      },
    },
  },
  SendMessageRequest: {
    type: 'object',
    required: ['to'],
    properties: {
      to: {
        type: 'string',
        description: 'Recipient in international format with a leading `+`.',
        examples: ['+2348012345678'],
      },
      channel: {
        type: 'string',
        enum: ['whatsapp', 'email', 'sms'],
        default: 'whatsapp',
        description: 'With `email` or `sms`, send a **transactional** template: `to` is an email address or a phone number, and `template` is `{ "id": "<template id>", "params": { "<name>": "<value>" } }`. Every parameter the template declares is required.',
      },
      contact_id: {
        ...uuid,
        description: 'With `channel` `email` or `sms`: the saved contact the message is for. **Required when the template uses contact details** (name, first name, last name, company, a custom field, the teammate\'s name or a rotation by tag): their values come from this contact. Not needed when the template only uses `params`, dates or the business name. Missing: `400 missing_contact`. Not in your workspace: `404 contact_not_found`.',
      },
      type: {
        type: 'string',
        enum: ['text', 'template', 'interactive', 'image', 'video', 'document', 'audio'],
        default: 'text',
      },
      text: {
        type: 'string',
        description: 'Message body for `text`, or the caption for media (max 1024 characters, not for audio).',
      },
      media_url: {
        type: 'string',
        format: 'uri',
        description: 'Publicly reachable URL of the file. Required for `image`, `video`, `document` and `audio`.',
      },
      filename: { type: 'string', description: 'Filename shown for `document` messages.' },
      template: {
        type: 'object',
        description: 'Required when `type` is `template`.',
        required: ['name'],
        properties: {
          name: { type: 'string', examples: ['order_update'] },
          language: { type: 'string', default: 'en_US', examples: ['en_US'] },
          params: {
            description:
              'Template variables. An array is the positional body values `{{1}}, {{2}}…`. An object gives header, body and button values.',
            oneOf: [
              { type: 'array', items: { type: 'string' }, examples: [['A123', 'Friday']] },
              {
                type: 'object',
                properties: {
                  body: { type: 'array', items: { type: 'string' } },
                  headerText: { type: 'string', description: 'Value for a text header variable.' },
                  headerMediaUrl: { type: 'string', format: 'uri', description: 'Override the template media header for this send.' },
                  headerMediaId: { type: 'string', description: 'Send the header media by Meta media id.' },
                  buttonParams: {
                    type: 'object',
                    additionalProperties: { type: 'string' },
                    description: 'Values for URL or copy-code buttons, keyed by the button index in the template.',
                  },
                },
              },
            ],
          },
        },
      },
      interactive_payload: {
        type: 'object',
        description:
          'Required when `type` is `interactive`. Either reply buttons (`kind: "buttons"`, 1 to 3 buttons) or a list (`kind: "list"`, up to 10 rows in up to 10 sections).',
        required: ['kind', 'body'],
        properties: {
          kind: { type: 'string', enum: ['buttons', 'list'] },
          body: { type: 'string', maxLength: 1024 },
          header: { type: 'string', maxLength: 60 },
          footer: { type: 'string', maxLength: 60 },
          buttons: {
            type: 'array',
            minItems: 1,
            maxItems: 3,
            items: {
              type: 'object',
              required: ['id', 'title'],
              properties: { id: { type: 'string' }, title: { type: 'string', maxLength: 20 } },
            },
          },
          button_label: { type: 'string', maxLength: 20, description: 'Label of the button that opens a list.' },
          sections: {
            type: 'array',
            maxItems: 10,
            items: {
              type: 'object',
              required: ['rows'],
              properties: {
                title: { type: 'string' },
                rows: {
                  type: 'array',
                  items: {
                    type: 'object',
                    required: ['id', 'title'],
                    properties: {
                      id: { type: 'string' },
                      title: { type: 'string', maxLength: 24 },
                      description: { type: 'string', maxLength: 72 },
                    },
                  },
                },
              },
            },
          },
        },
      },
      reply_to_message_id: { ...uuid, description: 'Quote an earlier message in the same conversation (its `id`).' },
      from: {
        ...FROM_NUMBER,
        description: FROM_NUMBER.description + ' With `channel` `email`: one of your sender or mailbox addresses; with `sms`: one of the sender IDs offered to you. Optional for both (the first one is used); one that is not yours is refused with `invalid_from`.',
      },
      whatsapp_config_id: {
        ...uuid,
        description: 'Alternative to `from`: the number\'s `id` from `GET /channels`. Use one of the two, not both.',
      },
      name: { type: 'string', description: 'Name for the contact, used only if the contact is created by this call.' },
    },
  },
  TransactionalSendResponse: {
    type: 'object',
    description: 'The answer for `channel` `email` or `sms`.',
    properties: {
      data: {
        type: 'object',
        properties: {
          channel: { type: 'string', enum: ['email', 'sms'] },
          status: { type: 'string', enum: ['sent', 'unconfirmed'], description: '`sent`: handed to the email or SMS service. `unconfirmed` (SMS only): the service did not answer, so it may have gone; it is never sent twice. The final result arrives by webhook.' },
          message_id: { ...uuid, description: 'The id the `message.status_updated` webhook carries for this message. Not given when the same `Idempotency-Key` was used before.' },
          to: { type: 'string', description: 'The address or number it went to, as we cleaned it.' },
          parts: { type: 'integer', description: 'SMS only: how many text parts the message took.' },
          credits: { type: 'integer', description: 'SMS only: the SMS credits used (refunded if the text cannot be sent).' },
          duplicate: { type: 'boolean', description: 'True when the same `Idempotency-Key` was used before: nothing was sent again.' },
        },
      },
    },
  },
  SendMessageResponse: {
    type: 'object',
    properties: {
      data: {
        type: 'object',
        properties: {
          message_id: { ...uuid, description: 'Our id for the message.' },
          whatsapp_message_id: { type: 'string', description: 'WhatsApp message id (`wamid…`).' },
          status: { type: 'string', enum: ['sent', 'queued'], description: '`queued` = WhatsApp is limiting the number and it goes out shortly. `sent` = accepted. Later statuses arrive by webhook or `GET /messages/{id}`.' },
          conversation_id: uuid,
          contact_id: uuid,
          contact_created: { type: 'boolean', description: 'True if this call created the contact.' },
        },
      },
    },
  },
  Message: {
    type: 'object',
    properties: {
      id: uuid,
      conversation_id: uuid,
      direction: { type: 'string', enum: ['inbound', 'outbound'] },
      sender_type: { type: 'string' },
      content_type: { type: 'string' },
      content_text: { type: ['string', 'null'] },
      media_url: { type: ['string', 'null'] },
      template_name: { type: ['string', 'null'] },
      whatsapp_message_id: { type: ['string', 'null'] },
      status: { type: 'string', enum: ['sending', 'sent', 'delivered', 'read', 'failed'] },
      reply_to_message_id: { type: ['string', 'null'] },
      interactive_reply_id: { type: ['string', 'null'] },
      error: {
        description: 'Why WhatsApp could not deliver the message. `null` unless it failed.',
        oneOf: [
          { type: 'null' },
          {
            type: 'object',
            properties: {
              code: { type: ['integer', 'null'], description: "WhatsApp (Meta) error code, e.g. `131026`." },
              title: { type: ['string', 'null'] },
              details: { type: ['string', 'null'] },
            },
          },
        ],
      },
      created_at: ts,
    },
  },
  Template: {
    type: 'object',
    properties: {
      id: uuid,
      name: { type: 'string' },
      category: { type: 'string', enum: ['Marketing', 'Utility', 'Authentication'] },
      language: { type: 'string' },
      status: {
        type: 'string',
        description: 'Meta approval status.',
        enum: ['DRAFT', 'PENDING', 'APPROVED', 'REJECTED', 'PAUSED', 'DISABLED', 'IN_APPEAL', 'PENDING_DELETION'],
      },
      header_type: { type: ['string', 'null'] },
      header_content: { type: ['string', 'null'] },
      body_text: { type: 'string' },
      footer_text: { type: ['string', 'null'] },
      buttons: { type: ['array', 'null'], items: { $ref: '#/components/schemas/TemplateButton' } },
      sample_values: { type: ['object', 'null'] },
      meta_template_id: { type: ['string', 'null'] },
      rejection_reason: { type: ['string', 'null'] },
      submission_error: { type: ['string', 'null'] },
      whatsapp_config_id: { type: ['string', 'null'], description: 'The WhatsApp number this template belongs to (`id` from `GET /channels`).' },
      last_submitted_at: { type: ['string', 'null'], format: 'date-time' },
      created_at: ts,
    },
  },
  TemplateButton: {
    oneOf: [
      {
        type: 'object',
        required: ['type', 'text'],
        properties: { type: { const: 'QUICK_REPLY' }, text: { type: 'string', maxLength: TEMPLATE_LIMITS.buttonTextMaxLength } },
      },
      {
        type: 'object',
        required: ['type', 'text', 'url'],
        properties: {
          type: { const: 'URL' },
          text: { type: 'string', maxLength: TEMPLATE_LIMITS.buttonTextMaxLength },
          url: { type: 'string', description: 'May end with `{{1}}` for a dynamic suffix (then `example` is required).' },
          example: { type: 'string' },
        },
      },
      {
        type: 'object',
        required: ['type', 'text', 'phone_number'],
        properties: {
          type: { const: 'PHONE_NUMBER' },
          text: { type: 'string', maxLength: TEMPLATE_LIMITS.buttonTextMaxLength },
          phone_number: { type: 'string' },
        },
      },
      {
        type: 'object',
        description: 'Returned on Authentication templates. Not accepted in requests.',
        required: ['type', 'text', 'otp_type'],
        properties: {
          type: { const: 'OTP' },
          text: { type: 'string' },
          otp_type: { type: 'string', enum: ['COPY_CODE'] },
        },
      },
      {
        type: 'object',
        required: ['type', 'text', 'example'],
        properties: {
          type: { const: 'COPY_CODE' },
          text: { type: 'string', maxLength: TEMPLATE_LIMITS.buttonTextMaxLength },
          example: { type: 'string' },
        },
      },
    ],
  },
  CreateTemplateRequest: {
    type: 'object',
    required: ['name', 'category', 'language'],
    properties: {
      name: { type: 'string', pattern: TEMPLATE_LIMITS.nameRegex.source, description: 'Lowercase letters, digits and underscores.' },
      category: {
        type: 'string',
        enum: ['Marketing', 'Utility', 'Authentication'],
        description:
          'Use `Authentication` for one-time codes. Authentication templates have fixed wording written by WhatsApp: send only `name`, `language`, `category` and optionally `auth_options`; `body_text` is ignored.',
      },
      auth_options: {
        type: 'object',
        description: 'Only for `Authentication` templates.',
        properties: {
          add_security_recommendation: { type: 'boolean', default: true, description: 'Adds "For your security, do not share this code."' },
          code_expiration_minutes: { type: 'integer', minimum: 1, maximum: 90, default: 10, description: 'Shown as "This code expires in N minutes."' },
          otp_type: { type: 'string', enum: ['COPY_CODE'], default: 'COPY_CODE' },
        },
      },
      language: { type: 'string', examples: ['en_US'], description: 'Exact Meta language code; `en` and `en_US` are different.' },
      header_type: { type: 'string', enum: ['TEXT', 'IMAGE', 'VIDEO', 'DOCUMENT'] },
      header_content: { type: 'string', maxLength: TEMPLATE_LIMITS.headerTextMaxLength, description: 'Header text for `TEXT` headers.' },
      header_media_url: { type: 'string', format: 'uri', description: 'Public sample file for media headers.' },
      header_handle: { type: 'string', description: 'Meta resumable-upload handle, as an alternative to `header_media_url`.' },
      body_text: {
        type: 'string',
        maxLength: TEMPLATE_LIMITS.bodyMaxLength,
        description: 'Required for Marketing and Utility templates.',
        examples: ['Hello {{1}}, your order {{2}} is confirmed.'],
      },
      footer_text: { type: 'string', maxLength: TEMPLATE_LIMITS.footerMaxLength },
      buttons: { type: 'array', maxItems: TEMPLATE_LIMITS.maxButtonsTotal, items: { $ref: '#/components/schemas/TemplateButton' } },
      sample_values: {
        type: 'object',
        description: 'Example values Meta uses to review variables. Required when the body or header uses `{{n}}`.',
        properties: { body: { type: 'array', items: { type: 'string' } }, header: { type: 'array', items: { type: 'string' } } },
      },
      from: FROM_NUMBER_TEMPLATE,
      whatsapp_config_id: { ...uuid, description: 'Alternative to `from`: the number\'s `id` from `GET /channels`.' },
    },
  },
  CreateVerificationRequest: {
    type: 'object',
    required: ['to'],
    properties: {
      to: { type: 'string', description: 'Recipient in international format with a leading `+`.', examples: ['+2348012345678'] },
      code: {
        type: 'string',
        pattern: '^[A-Za-z0-9]{4,15}$',
        description: 'Bring your own code (4 to 15 letters or digits). Omit it and OgaDesk generates a numeric code for you.',
      },
      code_length: { type: 'integer', minimum: 4, maximum: 8, default: 6, description: 'Length of the generated code.' },
      ttl_seconds: { type: 'integer', minimum: 60, maximum: 900, default: 300, description: 'How long the code stays valid.' },
      from: FROM_NUMBER,
      whatsapp_config_id: { ...uuid, description: 'Alternative to `from`: the number\'s `id` from `GET /channels`. Use one of the two, not both.' },
      template: {
        type: 'object',
        description: 'The approved authentication template to use. Defaults to `otp_verification` in `en_US`.',
        properties: { name: { type: 'string', default: 'otp_verification' }, language: { type: 'string', default: 'en_US' } },
      },
      metadata: { type: 'object', description: 'Anything you want echoed back (up to 1 KB), for example your user id.' },
    },
  },
  Verification: {
    type: 'object',
    properties: {
      id: uuid,
      status: {
        type: 'string',
        enum: ['pending', 'approved', 'failed', 'expired', 'canceled'],
        description:
          '`pending` until the code is checked; `approved` after a correct check; `failed` when the send failed or the guesses ran out; `expired` after `ttl_seconds`; `canceled` when a newer code replaced it.',
      },
      channel: { type: 'string', enum: ['whatsapp'] },
      to: { type: 'string' },
      expires_at: ts,
      created_at: ts,
      attempts_remaining: { type: 'integer', description: 'Wrong guesses left (5 in total).' },
      message_id: { ...uuid, description: 'The WhatsApp message that carried the code. Use `GET /messages/{id}` for its delivery status.' },
      metadata: { type: ['object', 'null'] },
      delivery: {
        type: 'object',
        properties: {
          status: { type: ['string', 'null'], enum: ['sending', 'sent', 'delivered', 'read', 'failed', null] },
          error: {
            oneOf: [
              { type: 'null' },
              {
                type: 'object',
                properties: { code: { type: ['integer', 'null'] }, title: { type: ['string', 'null'] }, details: { type: ['string', 'null'] } },
              },
            ],
          },
        },
      },
    },
  },
  VerificationCheckResult: {
    type: 'object',
    properties: {
      id: uuid,
      status: { type: 'string', enum: ['pending', 'approved', 'failed', 'expired', 'canceled'] },
      attempts_remaining: { type: 'integer' },
    },
  },
  Usage: {
    type: 'object',
    properties: {
      plan: { type: 'string', examples: ['Free'] },
      period: {
        type: 'object',
        description: 'The current allowance period (calendar month, UTC).',
        properties: { start: ts, end: ts },
      },
      messages: { $ref: '#/components/schemas/Meter', description: 'Template messages sent this period.' },
      api_keys: { $ref: '#/components/schemas/Meter' },
      webhook_endpoints: { $ref: '#/components/schemas/Meter' },
      whatsapp_numbers: { $ref: '#/components/schemas/Meter' },
    },
  },
  Meter: {
    type: 'object',
    properties: {
      limit: { type: ['integer', 'null'], description: '`null` means unlimited.' },
      used: { type: 'integer' },
      remaining: { type: ['integer', 'null'] },
    },
  },
  WebhookEndpoint: {
    type: 'object',
    properties: {
      id: uuid,
      url: { type: 'string', format: 'uri' },
      events: { type: 'array', items: { type: 'string' } },
      is_active: { type: 'boolean' },
      last_delivery_at: { type: ['string', 'null'], format: 'date-time' },
      failure_count: { type: 'integer' },
      created_at: ts,
    },
  },
  Tag: {
    type: 'object',
    properties: { id: uuid, name: { type: 'string' }, color: { type: 'string', examples: ['#3b82f6'] } },
  },
  Contact: {
    type: 'object',
    properties: {
      id: uuid,
      phone: { type: 'string', examples: ['2348012345678'] },
      name: { type: ['string', 'null'] },
      email: { type: ['string', 'null'] },
      company: { type: ['string', 'null'] },
      tags: { type: 'array', items: { $ref: '#/components/schemas/Tag' } },
      custom_fields: { type: 'object', description: 'Field key to typed value.', examples: [{ plan: 'Gold', amount: 15000 }] },
      lead_source: { type: ['string', 'null'] },
      utm_source: { type: ['string', 'null'] },
      utm_medium: { type: ['string', 'null'] },
      utm_campaign: { type: ['string', 'null'] },
      blocked: { type: 'boolean' },
      archived_by_plan: { type: 'boolean' },
      created_at: ts,
      updated_at: ts,
    },
  },
  ContactWrite: {
    type: 'object',
    properties: {
      phone: { type: 'string', description: 'International format with a leading `+`.' },
      name: { type: ['string', 'null'] },
      email: { type: ['string', 'null'] },
      company: { type: ['string', 'null'] },
      tags: { type: 'array', items: { type: 'string' }, description: 'Tag names; missing ones are created.' },
      custom_fields: { type: 'object', description: 'Field key to value; `null` or `""` clears one.' },
      blocked: { type: 'boolean', description: 'Edits only.' },
    },
  },
  CustomField: {
    type: 'object',
    properties: {
      id: uuid,
      key: { type: 'string' },
      field_name: { type: 'string' },
      field_type: { type: 'string' },
      field_options: { type: 'object' },
      show_in_table: { type: 'boolean' },
      sort_order: { type: 'integer' },
      required: { type: 'boolean' },
      archived_at: { type: ['string', 'null'], format: 'date-time' },
    },
  },
  CustomFieldWrite: {
    type: 'object',
    required: ['name'],
    properties: {
      name: { type: 'string', maxLength: 80 },
      type: { type: 'string', enum: ['text', 'number', 'bool', 'date', 'datetime', 'enum', 'multi_enum', 'url', 'email', 'phone', 'reference', 'media'], default: 'text' },
      key: { type: 'string' },
      options: { type: 'object', description: 'Per type, e.g. `{ "options": ["Gold"] }` for enum.' },
      description: { type: 'string' },
      required: { type: 'boolean' },
      default_value: { type: 'string' },
      show_in_table: { type: 'boolean' },
    },
  },
  CustomFieldPatch: {
    type: 'object',
    properties: {
      name: { type: 'string', maxLength: 80 },
      options: { type: 'object' },
      description: { type: 'string' },
      required: { type: 'boolean' },
      default_value: { type: 'string' },
      show_in_table: { type: 'boolean' },
      sort_order: { type: 'integer' },
      archived: { type: 'boolean' },
    },
  },
  Filter: {
    type: 'object',
    required: ['rules'],
    properties: {
      version: { type: 'integer', enum: [1] },
      op: { type: 'string', enum: ['and', 'or'] },
      rules: { type: 'array', items: { type: 'object', properties: { field: { type: 'string' }, operator: { type: 'string' }, value: {} } } },
    },
  },
  Form: {
    type: 'object',
    properties: {
      id: uuid,
      name: { type: 'string' },
      kind: { type: 'string', enum: ['lead', 'support'] },
      status: { type: 'string', enum: ['draft', 'active', 'paused'] },
      url: { type: 'string' },
      embed_script: { type: 'string' },
      fields: { type: 'array', items: { type: 'object' } },
      settings: { type: 'object' },
      created_at: ts,
      updated_at: ts,
    },
  },
  Lead: {
    type: 'object',
    properties: {
      id: uuid,
      contact_id: { type: ['string', 'null'] },
      answers: { type: 'object', description: 'Field id to `{ label, value }`.' },
      score: { type: ['integer', 'null'] },
      qualified: { type: ['boolean', 'null'] },
      outcome: { type: 'string', description: '`accepted`, `held`, `spam` and others.' },
      utm: { type: ['object', 'null'] },
      country: { type: ['string', 'null'] },
      referrer: { type: ['string', 'null'] },
      created_at: ts,
    },
  },
  Conversation: {
    type: 'object',
    properties: {
      id: uuid,
      contact_id: uuid,
      channel: { type: 'string', enum: ['whatsapp', 'web_chat', 'email'] },
      status: { type: 'string', enum: ['open', 'pending', 'closed'] },
      assigned_agent_id: { type: ['string', 'null'] },
      last_message_text: { type: ['string', 'null'] },
      last_message_at: { type: ['string', 'null'], format: 'date-time' },
      unread_count: { type: 'integer' },
      contact: { type: ['object', 'null'] },
      created_at: ts,
      updated_at: ts,
    },
  },
  BulkReply: {
    type: 'object',
    properties: {
      summary: { type: 'object', description: 'Counts: `total` and one per status.', examples: [{ total: 2, updated: 1, failed: 1 }] },
      results: {
        type: 'array',
        items: {
          type: 'object',
          properties: { row: { type: 'integer', description: 'Position in your request, from 1.' }, id: { type: 'string' }, status: { type: 'string' }, error: { type: 'string' } },
        },
      },
    },
  },
  ImportReply: {
    type: 'object',
    properties: {
      summary: { type: 'object', examples: [{ total: 2, created: 1, existing: 1 }] },
      results: {
        type: 'array',
        items: { type: 'object', properties: { row: { type: 'integer' }, phone: { type: 'string' }, status: { type: 'string' }, error: { type: 'string' } } },
      },
    },
  },
}
