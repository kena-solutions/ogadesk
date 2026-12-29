// Markdown guides rendered at the top of the API reference (Scalar shows the
// headings as sidebar entries). Kept as plain strings so they can be reviewed
// like prose. Reference material (scopes, events) is generated from code in
// index.ts, not written here, so it cannot drift.

import { buildSetup } from '@/lib/api-keys/setup'

export const INTRODUCTION = `
# Introduction

The OgaDesk API lets your backend send WhatsApp messages and templates, transactional emails and SMS, read delivery status and receive events, using your own WhatsApp Business number, sending domain and sender IDs.

**Base URL:** \`{{BASE_URL}}/api/v1\`

All requests and responses are JSON. Every successful response is wrapped as \`{ "data": ... }\`; list responses add \`"meta": { "next_cursor": ... }\`; errors are \`{ "error": { "code", "message" } }\`.

## Quickstart: send your first message

1. In the dashboard, connect a WhatsApp number (**Settings → WhatsApp**).
2. Create an API key (**Settings → API keys**) with the \`messages:send\` scope. The key is shown once, so copy it.
3. Send a message:

\`\`\`bash
curl -X POST {{BASE_URL}}/api/v1/messages \\
  -H "Authorization: Bearer $OGADESK_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "to": "+2348012345678",
    "type": "template",
    "template": { "name": "hello_world", "language": "en_US" }
  }'
\`\`\`

A message to a number that has not written to you in the last 24 hours must be an approved **template**. Free-form \`text\` works inside the 24-hour customer-service window.

## Send one-time codes (OTP)

Use WhatsApp instead of SMS for verification codes. Two calls:

1. **One-time setup.** Create an *authentication template* (WhatsApp writes the wording, you choose the expiry). Meta usually approves it within minutes.

\`\`\`bash
curl -X POST {{BASE_URL}}/api/v1/templates \\
  -H "Authorization: Bearer $OGADESK_API_KEY" -H "Content-Type: application/json" \\
  -d '{ "name": "otp_verification", "language": "en_US", "category": "Authentication",
        "auth_options": { "code_expiration_minutes": 10 } }'
\`\`\`

Check \`GET /templates?status=APPROVED\` until it appears.

2. **Send a code** when a user signs in, then **check** what they type:

\`\`\`bash
# send (needs the otp:send scope)
curl -X POST {{BASE_URL}}/api/v1/verifications \\
  -H "Authorization: Bearer $OGADESK_API_KEY" -H "Content-Type: application/json" \\
  -d '{ "to": "+2348012345678" }'
# -> { "data": { "id": "9b1f...", "status": "pending", "expires_at": "...", ... } }

# check (needs the otp:verify scope)
curl -X POST {{BASE_URL}}/api/v1/verifications/9b1f.../check \\
  -H "Authorization: Bearer $OGADESK_API_KEY" -H "Content-Type: application/json" \\
  -d '{ "code": "482913" }'
# -> { "data": { "id": "9b1f...", "status": "approved", "attempts_remaining": 4 } }
\`\`\`

How it behaves:

- **We hold no codes.** OgaDesk generates the code and stores only a keyed hash, never the code itself. Prefer to generate it yourself? Pass \`code\` (4 to 15 letters or digits) and we only deliver it.
- **Expiry and guesses.** A code is valid for \`ttl_seconds\` (default 300, up to 900) and allows 5 wrong guesses; then the verification is \`failed\`.
- **Resends.** Sending again to the same number cancels the previous pending code.
- **Abuse protection.** At most 5 codes per number every 10 minutes (\`429 otp_rate_limited\`, with \`Retry-After\`). Add your own per-user limits too.
- **Delivery.** \`GET /verifications/{id}\` returns \`delivery.status\` (\`sent\`, \`delivered\`, \`read\`, \`failed\`) and, on failure, WhatsApp's \`error\` (for example the number is not on WhatsApp). The \`message.status_updated\` webhook carries the same \`error\` and a \`verification_id\`.
- **Several numbers?** Pass \`from\` (for example \`+2348127216323\`) to choose which WhatsApp number sends the code. See [Several WhatsApp numbers](#several-whatsapp-numbers).
- **Costs.** WhatsApp bills authentication messages per message to your WhatsApp Business account.

## Several WhatsApp numbers

A workspace can connect more than one WhatsApp number. With a single number nothing changes: every call uses it. With two or more, say which number a call uses with \`from\`, the number itself in international format:

\`\`\`bash
# which numbers do I have?
curl {{BASE_URL}}/api/v1/channels -H "Authorization: Bearer $OGADESK_API_KEY"
# -> { "data": { "whatsapp": [ { "id": "...", "phone": "+234 812 721 6323", "status": "connected" }, ... ] } }

# send from one of them
curl -X POST {{BASE_URL}}/api/v1/messages \\
  -H "Authorization: Bearer $OGADESK_API_KEY" -H "Content-Type: application/json" \\
  -d '{ "from": "+2348127216323", "to": "+2348012345678", "type": "text", "text": "Hello" }'
\`\`\`

- **Where \`from\` works:** \`POST /messages\`, \`POST /verifications\` and \`POST /templates\`; \`GET /templates\` takes \`?from=\` to list one number's templates.
- **Spacing doesn't matter.** \`+234 812 721 6323\` and \`+2348127216323\` are the same number.
- **Templates belong to one number.** A template is approved per number, so create it with \`from\` and send it from the same number. The template's \`whatsapp_config_id\` shows where it lives.
- **Replies stay on the same number.** Sending to a customer who already wrote to one of your numbers uses that number unless you pass \`from\`.
- **Errors.** No \`from\` with several numbers, to a customer who has not written to any of them yet, returns \`400 ambiguous_connection\`; a \`from\` that is not one of your numbers returns \`400 bad_request\` and lists the numbers you have.
- **Prefer ids?** \`whatsapp_config_id\` (the \`id\` from \`/channels\`) still works everywhere. Pass one of the two, not both.

## Transactional email and SMS

Send a **transactional** email or SMS template (one marked Transactional in **Templates**, and ready) with the same \`POST /messages\` call. Open a template's **Use via API** panel to copy a ready example.

\`\`\`bash
curl -X POST {{BASE_URL}}/api/v1/messages \\
  -H "Authorization: Bearer $OGADESK_API_KEY" -H "Content-Type: application/json" \\
  -H "Idempotency-Key: order-A1042" \\
  -d '{ "channel": "email", "from": "hello@yourdomain.com", "to": "amina@example.com",
        "template": { "id": "<template id>", "params": { "order_id": "A1042" } } }'
# -> { "data": { "channel": "email", "status": "sent", "message_id": "5c1c...", "to": "amina@example.com" } }
\`\`\`

- **Parameters.** Values you type in the template as \`{{param.order_id}}\` come from \`template.params\`. Every parameter the template declares is required (\`400 missing_params\`).
- **Contact details.** A template that uses the contact's name, custom fields and similar needs \`contact_id\` (the saved contact's id): \`400 missing_contact\` without it, \`404 contact_not_found\` for an unknown one. Templates that only use parameters never need it. \`to\` is always the recipient.
- **Who it comes from.** \`from\` is optional. Email: one of your sender or mailbox addresses. SMS: one of the sender IDs offered for the recipient's country. Left out, the first one is used (for SMS, the sender ID chosen on the template, if it can reach that country). A \`from\` that is not yours is \`400 invalid_from\` and the error lists the ones you can use.
- **Safe retries.** Send an \`Idempotency-Key\`; a repeat answers \`200\` with \`duplicate: true\` and sends nothing.
- **Delivery.** \`data.message_id\` is the id the \`message.status_updated\` webhook carries, with \`channel\`, \`to\` and \`status\` (\`delivered\`, \`failed\`, \`bounced\` or \`complained\`). Opens and clicks are not reported for these sends.
- **Costs.** An SMS uses SMS credits, returned if it cannot be sent (\`402 no_sms_credits\` when you have none). An email counts toward your email allowance (\`402 quota_exceeded\`).
- **To many people.** Use [bulk messaging](#description/bulk-messaging): one call for up to 100 recipients.

## Bulk messaging

Send one message to many people in a single call. Which call depends on the channel.

| Channel | Call | Recipients per call | Scope |
| --- | --- | --- | --- |
| WhatsApp (approved template) | \`POST /broadcasts\` | 1,000 | \`broadcasts:send\` |
| SMS (transactional template) | \`POST /messages/bulk\` | 100 | \`messages:send\` |
| Email (transactional template) | \`POST /messages/bulk\` | 100 | \`messages:send\` |

**SMS and email**

\`\`\`bash
curl -X POST {{BASE_URL}}/api/v1/messages/bulk \\
  -H "Authorization: Bearer $OGADESK_API_KEY" -H "Content-Type: application/json" \\
  -H "Idempotency-Key: orders-2026-07-01" \\
  -d '{ "channel": "sms", "template": { "id": "<template id>", "params": { "shop": "Ada Foods" } },
        "recipients": [
          { "to": "+2348012345678", "params": { "order_id": "A1042" } },
          { "to": "+254712345678", "params": { "order_id": "A1043" } }
        ] }'
# -> { "data": { "summary": { "total": 2, "sent": 1, "failed": 1 },
#      "results": [ { "row": 1, "to": "+2348012345678", "status": "sent", "message_id": "5c1c...", "parts": 1, "credits": 1 },
#                   { "row": 2, "to": "+254712345678", "status": "failed", "code": "number_not_supported", "error": "..." } ] } }
\`\`\`

- **Parameters.** \`template.params\` applies to everyone; a recipient's own \`params\` win over it.
- **Each recipient stands alone.** The call answers \`200\` even when some fail, so check \`results\`. \`status\` is \`sent\`, \`unconfirmed\`, \`duplicate\` or \`failed\` (with the same \`code\` a single send gives).
- **Safe retries.** Send an \`Idempotency-Key\`. Repeating the same request sends nothing again to those already sent (\`duplicate\`) and tries the failed ones again. Keep the recipients in the same order.
- **Same rules as a single send.** Only transactional templates, the same \`from\` and \`contact_id\` rules, the same credits, allowance and delivery webhooks.
- **Limits.** 10 bulk calls a minute per key. For more than 100 people, send several calls.

**WhatsApp**

\`\`\`bash
curl -X POST {{BASE_URL}}/api/v1/broadcasts \\
  -H "Authorization: Bearer $OGADESK_API_KEY" -H "Content-Type: application/json" \\
  -d '{ "name": "July promo", "template_name": "promo_july",
        "recipients": [ { "to": "+2348012345678", "params": ["Ada"] }, { "to": "+254712345678", "params": ["Juma"] } ] }'
\`\`\`

It answers \`202\` at once and sends in the background: follow it with \`GET /broadcasts/{id}\`. Instead of \`recipients\` you can pass \`segment_id\` or \`filter\`. Recipients count toward your monthly template messages.

**Marketing by SMS or email** is not sent through the API: create the broadcast in the dashboard, where unsubscribes and sending hours are applied.

## Authentication

Send your key in the \`Authorization\` header:

\`\`\`
Authorization: Bearer ogadesk_live_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
\`\`\`

Keys are created by workspace admins and carry **scopes**. A key can only call the endpoints its scopes allow; a missing scope returns \`403 forbidden\`. A missing, malformed, revoked or expired key returns \`401 unauthorized\`. Keep keys on your server; never ship them in a browser or mobile app (the API does not send CORS headers).

## Errors

Errors always look like this:

\`\`\`json
{ "error": { "code": "bad_request", "message": "'to' is required" } }
\`\`\`

Branch on \`code\`, not on \`message\` (messages may be reworded).

| HTTP | code | Meaning |
| --- | --- | --- |
| 400 | \`bad_request\` | Invalid input |
| 400 | \`whatsapp_not_configured\` | The workspace has no connected WhatsApp number |
| 401 | \`unauthorized\` | Missing, malformed, unknown, revoked or expired key |
| 402 | \`plan_limit\` | Your plan does not include this feature, or a count limit (API keys, webhooks, numbers) is reached |
| 402 | \`quota_exceeded\` | The plan's monthly message allowance is used up |
| 403 | \`forbidden\` | The key lacks the required scope |
| 404 | \`not_found\` | The resource does not exist in your workspace |
| 409 | \`conflict\` | The resource already exists |
| 404 | \`template_not_found\` | No authentication template with that name/language |
| 409 | \`template_not_approved\` | The template is still pending or was rejected by Meta |
| 400 | \`ambiguous_connection\` | The workspace has several WhatsApp numbers: pass \`from\` |
| 429 | \`rate_limited\` | Too many requests; see \`Retry-After\` |
| 429 | \`otp_rate_limited\` | Too many codes requested for one phone number; see \`Retry-After\` |
| 502 | \`meta_error\` | WhatsApp (Meta) rejected the request; the message contains Meta's reason |
| 500 | \`internal\` | Something went wrong on our side |
| 503 | \`unavailable\` | Temporarily unavailable; retry |

## Plans, usage and limits

Each plan includes a monthly allowance of **template messages** (one-time codes, template sends and broadcast recipients). Free-form replies inside WhatsApp's 24-hour window are free and never use the allowance. The allowance resets on the first of each month (UTC). Plans also cap the number of API keys, webhook endpoints and WhatsApp numbers, and the **public API** itself is part of the plan.

When something is over a limit the API answers \`402\` with \`plan_limit\` or \`quota_exceeded\` and a message naming your plan. \`GET /usage\` shows where you stand, so you can warn yourself before you hit a limit:

\`\`\`bash
curl {{BASE_URL}}/api/v1/usage -H "Authorization: Bearer $OGADESK_API_KEY"
# -> { "data": { "plan": "Free", "messages": { "limit": 1000, "used": 212, "remaining": 788 }, ... } }
\`\`\`

## Rate limits

Each key is limited to **120 requests per minute**. When exceeded the API returns \`429\` with \`Retry-After\` (seconds) and \`X-RateLimit-Limit\`, \`X-RateLimit-Remaining\`, \`X-RateLimit-Reset\` (unix seconds) headers. Back off and retry after the delay. Rate-limit headers are only sent on \`429\` responses.

## Pagination

List endpoints take \`limit\` (1 to 100, default 50) and an opaque \`cursor\`. Pass the previous response's \`meta.next_cursor\` as \`cursor\` to get the next page; \`null\` means you have reached the end. Results are newest first.

## Phone numbers

Always use international format with a leading \`+\` and the country code, e.g. \`+2348012345678\`. Spaces, dashes and brackets are ignored. Numbers without a leading \`+\` are rejected so a message can never be delivered to the wrong country.

## Webhooks

Register an HTTPS endpoint (\`POST /webhooks\`, or add one in **Settings → Webhooks**) to be told when messages arrive or change status. Each delivery is a \`POST\` with a JSON body:

\`\`\`json
{
  "id": "5c1c9a52-...",
  "event": "message.status_updated",
  "occurred_at": "2026-11-20T10:15:00.000Z",
  "account_id": "...",
  "data": { "whatsapp_message_id": "wamid....", "conversation_id": "...", "status": "delivered" }
}
\`\`\`

Headers: \`X-Wacrm-Event\`, \`X-Wacrm-Webhook-Id\` (the endpoint id) and \`X-Wacrm-Signature\`.

### Verify the signature

\`X-Wacrm-Signature\` is \`t=<unix seconds>,v1=<hex>\` where \`v1\` is \`HMAC-SHA256(secret, "<t>.<raw body>")\`, using the \`whsec_...\` secret returned when you created the endpoint. Compute it over the **raw** request body, compare in constant time, and reject timestamps older than 5 minutes.

\`\`\`js
import crypto from 'node:crypto';

export function verify(rawBody, header, secret, toleranceSec = 300) {
  const parts = Object.fromEntries(header.split(',').map((p) => p.split('=')));
  const age = Math.abs(Date.now() / 1000 - Number(parts.t));
  if (!parts.t || !parts.v1 || age > toleranceSec) return false;
  const expected = crypto.createHmac('sha256', secret).update(\`\${parts.t}.\${rawBody}\`).digest('hex');
  const a = Buffer.from(parts.v1);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
\`\`\`

\`\`\`python
import hmac, hashlib, time

def verify(raw_body: bytes, header: str, secret: str, tolerance=300) -> bool:
    parts = dict(p.split("=", 1) for p in header.split(","))
    if abs(time.time() - int(parts["t"])) > tolerance:
        return False
    expected = hmac.new(secret.encode(), f"{parts['t']}.".encode() + raw_body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(parts["v1"], expected)
\`\`\`

### Delivery behaviour

- Respond with any \`2xx\` within **5 seconds**. Redirects are not followed.
- Each event is attempted **once** (no automatic retries). If you need certainty, also poll the message status endpoints.
- After **15 consecutive failures** the endpoint is disabled; re-enable it with \`PATCH /webhooks/{id}\`.
- The body \`id\` identifies the event; use it to de-duplicate.
- **Settings → Webhooks** keeps a delivery log for 14 days (status code, response and payload for every attempt) and can resend an event.
`;

// `{{BASE_URL}}` is filled in by buildOpenApiSpec, so the snippets reuse the same
// builders the Settings → API & MCP screen shows and cannot drift from it.
const mcpSnippet = (client: Parameters<typeof buildSetup>[2]) =>
  buildSetup('{{BASE_URL}}', null, client)[0].value

export const MCP_GUIDE = `
# Connect with MCP

OgaDesk has a hosted [Model Context Protocol](https://modelcontextprotocol.io) server, so AI assistants such as Claude, ChatGPT and Cursor can read and act on your workspace (contacts, conversations, forms, pipelines, broadcasts and more) in plain language, using the same API key as the REST API.

**Server URL:** \`{{BASE_URL}}/api/mcp\` (Streamable HTTP)

MCP is included on plans with the MCP feature; other plans get a \`402\` with a message saying so.

## Authentication

Create a key in **Settings → API & MCP** and send it with any of:

- \`Authorization: Bearer ogadesk_live_...\`
- \`X-API-Key: ogadesk_live_...\`
- \`?key=ogadesk_live_...\` on the URL, for apps that only accept a single link. Treat that link like a password.

The key's **scopes decide which tools exist**. A read-only key never sees a tool that sends a message, and every call is checked again by the API. Give an assistant only what it needs; you can revoke the key at any time.

## Claude Code

\`\`\`bash
${mcpSnippet('claudecode')}
\`\`\`

## Claude Desktop

Add this to \`claude_desktop_config.json\` (it needs Node.js for \`npx\`):

\`\`\`json
${mcpSnippet('claudedesktop')}
\`\`\`

## Cursor and other clients with HTTP support

\`\`\`json
{
  "mcpServers": {
    "ogadesk": {
      "url": "{{BASE_URL}}/api/mcp",
      "headers": { "X-API-Key": "YOUR_API_KEY" }
    }
  }
}
\`\`\`

## Apps that take a single link (Claude.ai, ChatGPT connectors)

Paste this as the server URL:

\`\`\`text
${mcpSnippet('url')}
\`\`\`

## What the tools cover

Start by asking the assistant to run \`whoami\` and \`get_usage\`: they show the account, the key's scopes and your plan limits.

| Area | Examples |
| --- | --- |
| Contacts and segments | list, search, filter, create, update, import, tag |
| Inbox | list conversations and messages, send a message |
| Templates and broadcasts | create templates, send and track broadcasts |
| Forms and leads | create and edit forms, read submissions, release held leads, import or export a form |
| Pipelines and deals | build pipelines, create and move deals |
| Automations and flows | create, validate and switch on automations and chatbot flows |
| Custom data | custom fields and tables with rows |
| Developer | webhooks, API keys, verification codes (OTP) |

Anything that messages customers or deletes data is only available to keys with the matching write scope, and assistants are told to ask you before doing it. The scope table below lists every scope.
`

export const CRM_GUIDE = `
# Contacts and custom fields

Add your own fields first, then fill them on contacts by their **key**.

\`\`\`bash
# 1. create fields (one with POST /custom-fields, several with /custom-fields/bulk)
curl -X POST {{BASE_URL}}/api/v1/custom-fields/bulk \\
  -H "Authorization: Bearer $OGADESK_API_KEY" -H "Content-Type: application/json" \\
  -d '{ "fields": [ { "name": "Plan", "type": "enum", "options": { "options": ["Gold", "Silver"] } },
                    { "name": "Renewal", "type": "date" } ] }'

# 2. create one contact
curl -X POST {{BASE_URL}}/api/v1/contacts \\
  -H "Authorization: Bearer $OGADESK_API_KEY" -H "Content-Type: application/json" \\
  -d '{ "phone": "+2348012345678", "name": "Ada", "custom_fields": { "plan": "Gold" } }'

# 3. or up to 500 at once
curl -X POST {{BASE_URL}}/api/v1/contacts/import \\
  -H "Authorization: Bearer $OGADESK_API_KEY" -H "Content-Type: application/json" \\
  -d '{ "contacts": [ { "phone": "+2348012345678", "name": "Ada" }, { "phone": "+2348098765432", "name": "Tunde" } ] }'

# 4. edit many
curl -X PATCH {{BASE_URL}}/api/v1/contacts/bulk \\
  -H "Authorization: Bearer $OGADESK_API_KEY" -H "Content-Type: application/json" \\
  -d '{ "ids": ["<contact id>"], "changes": { "custom_fields": { "plan": "Silver" } } }'

# 5. delete many (permanent; needs contacts:delete)
curl -X DELETE {{BASE_URL}}/api/v1/contacts/bulk \\
  -H "Authorization: Bearer $OGADESK_API_KEY" -H "Content-Type: application/json" \\
  -d '{ "ids": ["<contact id>"] }'
\`\`\`

**Bulk replies** are \`{ "summary": { "total": 2, ... }, "results": [ { "row": 1, "status": "updated" } ] }\`. One bad item does not stop the others, so check \`results\` for \`failed\`.

## Custom fields and filters

| Type | Value | Options |
| --- | --- | --- |
| \`text\` | string | |
| \`number\` | number or \`"15,000"\` | \`format\`, \`currency\`, \`min\`, \`max\` |
| \`bool\` | \`true\` / \`false\` | |
| \`date\` | \`"YYYY-MM-DD"\` | \`include_time\` |
| \`datetime\` | ISO time, UTC if no offset | |
| \`enum\` | one of \`options\` | \`options\` |
| \`multi_enum\` | array of \`options\` | \`options\` |
| \`url\`, \`email\`, \`phone\` | a link, address or \`+\` number | |
| \`reference\` | id of a row in a custom table | \`table_key\` |
| \`media\` | a file already uploaded in the app | \`accept\` |

Filters (used by segments, broadcasts and \`POST /contacts/filter\`) look like \`{ "version": 1, "op": "and", "rules": [ { "field": "cf:<field id>", "operator": "is", "value": "Gold" } ] }\`. \`field\` is \`name\`, \`phone\`, \`email\`, \`company\`, \`created_at\`, \`tags\`, \`blocked\`, \`lead_source\`, a \`utm_*\` field or \`cf:<custom field id>\`.

| Field type | Operators |
| --- | --- |
| text, url, email, phone | \`contains\`, \`not_contains\`, \`equals\`, \`not_equals\`, \`is_empty\`, \`is_set\` |
| number, date, datetime | \`eq\`, \`neq\`, \`gt\`, \`gte\`, \`lt\`, \`lte\`, \`between\`, \`is_empty\`, \`is_set\` |
| bool | \`is_true\`, \`is_false\`, \`is_empty\`, \`is_set\` |
| enum, reference | \`is\`, \`is_not\`, \`is_any_of\` (enum), \`is_empty\`, \`is_set\` |
| multi_enum, tags | \`has_any\`, \`has_all\`, \`has_none\` |

Dates also accept \`today\`, \`-7d\`, \`+30d\`, \`-1m\`, \`+1y\`.

# Forms, leads and live chat

A **form** is a lead form (\`kind: lead\`) or a support button (\`kind: support\`), which can run website live chat (template \`support_chat\`). Its leads are under \`/forms/{id}/submissions\`; its chats are conversations with \`channel: web_chat\`.

\`\`\`bash
# leads of a form
curl {{BASE_URL}}/api/v1/forms/<form id>/submissions -H "Authorization: Bearer $OGADESK_API_KEY"

# open live chats, then reply to one
curl "{{BASE_URL}}/api/v1/conversations?channel=web_chat&status=open" -H "Authorization: Bearer $OGADESK_API_KEY"
curl -X POST {{BASE_URL}}/api/v1/conversations/<conversation id>/messages \\
  -H "Authorization: Bearer $OGADESK_API_KEY" -H "Content-Type: application/json" \\
  -d '{ "text": "Hi, how can we help?" }'
\`\`\`
`
