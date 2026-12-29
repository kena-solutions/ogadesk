// The copy-and-paste examples for sending a template through the API. Pure: the panel only fills in this
// workspace's address, the template's id or name, and its own parameters.

export interface SnippetInput {
  /** https://app.example.com */
  origin: string
  channel: 'email' | 'sms' | 'whatsapp'
  /** Email and SMS: the template's id. */
  templateId?: string
  /** WhatsApp: the approved template's name and language. */
  templateName?: string
  language?: string
  /** Parameter keys (email, sms) or how many {{1}}-style variables the body has (whatsapp). */
  params: string[]
  /** How many positional variables a WhatsApp body has. */
  positional?: number
  /** Email and SMS: the sender the call comes from (the first one the workspace has); a placeholder when none yet. */
  from?: string
  /** Email and SMS: the template reads contact details, so the call must carry `contact_id`. */
  needsContact?: boolean
}

export const FROM_PLACEHOLDER = { email: 'hello@yourdomain.com', sms: 'YourBrand' } as const

export interface Snippets {
  endpoint: string
  /** The JSON body, pretty printed. */
  body: string
  curl: string
  javascript: string
  python: string
  response: string
  /** Email and SMS: the same message to several people (POST /messages/bulk). */
  bulk?: string
}

const EXAMPLE: Record<string, string> = { order_id: 'A1042', amount: '12,500', code: '482910', name: 'Amina', link: 'https://example.com/track/A1042' }
const example = (key: string) => EXAMPLE[key] ?? `your ${key.replace(/_/g, ' ')}`

/** The request body as an object, with example values. */
export function exampleBody(i: SnippetInput): Record<string, unknown> {
  if (i.channel === 'whatsapp') {
    const n = i.positional ?? i.params.length
    return {
      to: '+2348012345678',
      type: 'template',
      template: { name: i.templateName ?? 'your_template', language: i.language ?? 'en', ...(n > 0 ? { params: Array.from({ length: n }, (_, k) => `value ${k + 1}`) } : {}) },
    }
  }
  return {
    channel: i.channel,
    from: i.from || FROM_PLACEHOLDER[i.channel],
    to: i.channel === 'email' ? 'amina@example.com' : '+2348012345678',
    ...(i.needsContact ? { contact_id: '<contact id>' } : {}),
    template: { id: i.templateId ?? '<template id>', ...(i.params.length ? { params: Object.fromEntries(i.params.map((k) => [k, example(k)])) } : {}) },
  }
}

export function apiSnippets(i: SnippetInput): Snippets {
  const endpoint = `${i.origin.replace(/\/+$/, '')}/api/v1/messages`
  const body = JSON.stringify(exampleBody(i), null, 2)
  const curl = `curl -X POST ${endpoint} \\
  -H "Authorization: Bearer YOUR_API_KEY" \\
  -H "Content-Type: application/json" \\
  -H "Idempotency-Key: order-A1042" \\
  -d '${body}'`
  const javascript = `const res = await fetch('${endpoint}', {
  method: 'POST',
  headers: {
    Authorization: 'Bearer ' + process.env.OGADESK_API_KEY,
    'Content-Type': 'application/json',
    'Idempotency-Key': 'order-A1042',
  },
  body: JSON.stringify(${body.replace(/\n/g, '\n  ')}),
});
const { data, error } = await res.json();`
  const python = `import os, requests

res = requests.post(
    "${endpoint}",
    headers={
        "Authorization": "Bearer " + os.environ["OGADESK_API_KEY"],
        "Idempotency-Key": "order-A1042",
    },
    json=${body.replace(/"([^"]+)":/g, '"$1":').replace(/\n/g, '\n    ')},
)
print(res.json())`
  const response =
    i.channel === 'whatsapp'
      ? '{ "data": { "message_id": "…", "status": "sent", "conversation_id": "…" } }'
      : i.channel === 'email'
        ? '{ "data": { "channel": "email", "status": "sent", "message_id": "…", "to": "amina@example.com" } }'
        : '{ "data": { "channel": "sms", "status": "sent", "message_id": "…", "to": "+2348012345678", "parts": 1, "credits": 1 } }'
  if (i.channel === 'whatsapp') return { endpoint, body, curl, javascript, python, response }
  const { to, params, contact_id, ...shared } = exampleBody(i) as { to: string; params?: never; contact_id?: string; template: { id: string; params?: Record<string, string> }; channel: string; from: string }
  void params
  const person = { to, ...(contact_id ? { contact_id } : {}), ...(shared.template.params ? { params: shared.template.params } : {}) }
  const bulk = `curl -X POST ${endpoint}/bulk \\
  -H "Authorization: Bearer YOUR_API_KEY" \\
  -H "Content-Type: application/json" \\
  -H "Idempotency-Key: batch-1" \\
  -d '${JSON.stringify({ channel: shared.channel, from: shared.from, template: { id: shared.template.id }, recipients: [person] }, null, 2)}'`
  return { endpoint, body, curl, javascript, python, response, bulk }
}
