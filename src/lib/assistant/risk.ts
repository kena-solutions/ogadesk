// Which tool calls need the person's Approve/Cancel before they run. Reads and "create it as a draft" run on their own;
// anything that reaches customers, removes things, changes who has access, or switches something live waits.
// Pure, no I/O. The tool names are the MCP tool names (src/lib/mcp/*).

export type Risk = 'safe' | 'confirm'

/** Always confirm, by exact name. */
const CONFIRM = new Set<string>([
  'send_message', 'send_broadcast', 'send_verification', 'release_held_leads',
  'create_invitation', 'update_member_role', 'remove_member', 'revoke_invitation', 'update_workspace',
  'create_api_key', 'revoke_api_key', 'create_workspace',
  'create_webhook', 'update_webhook', 'delete_webhook',
  'import_contacts', 'create_template',
  'reply_to_conversation', 'update_contacts', 'update_conversations', 'update_custom_fields', 'update_form_submission',
])

/** Turning something on for real: confirm when the call sets the status/active flag to a live value. */
const ACTIVATE = new Set<string>(['set_flow_status', 'update_automation', 'update_flow', 'update_form', 'create_ai_agent', 'update_ai_agent'])

const isDelete = (name: string) => /^(delete|remove|archive|purge|revoke)_/.test(name)

export function classifyTool(name: string, args: Record<string, unknown> = {}): Risk {
  if (CONFIRM.has(name) || isDelete(name)) return 'confirm'
  if (ACTIVATE.has(name)) {
    const status = args.status
    if (status === 'active' || status === 'published' || status === 'live') return 'confirm'
    // An AI agent that answers customers by itself is turning something live too.
    if (args.active === true || args.is_active === true || args.publish === true || args.auto_reply_enabled === true) return 'confirm'
  }
  return 'safe'
}

const WORDS: Record<string, string> = {
  reply_to_conversation: 'Reply to a customer', update_contacts: 'Change several contacts', update_conversations: 'Change several conversations',
  update_custom_fields: 'Change several custom fields', update_form_submission: 'Change a form lead',
  send_message: 'Send a message to a customer', send_broadcast: 'Send a broadcast', send_verification: 'Send a verification code',
  release_held_leads: 'Release held form leads', create_invitation: 'Invite a teammate', update_member_role: "Change a teammate's role",
  remove_member: 'Remove a teammate', revoke_invitation: 'Cancel an invitation', update_workspace: 'Change workspace settings',
  create_api_key: 'Create an API key', revoke_api_key: 'Revoke an API key', create_workspace: 'Create a workspace',
  create_webhook: 'Create a webhook', update_webhook: 'Change a webhook', delete_webhook: 'Delete a webhook',
  import_contacts: 'Import contacts', create_template: 'Submit a message template to WhatsApp',
  set_flow_status: 'Change whether a flow is live', update_ai_agent: 'Change an AI agent (it may answer customers)', create_ai_agent: 'Create an AI agent that answers customers', update_automation: 'Change an automation', update_flow: 'Change a flow', update_form: 'Change a form',
}

/** A short, plain sentence for the approval card ("Send a broadcast: Black Friday to 120 contacts"). */
export function describeCall(name: string, args: Record<string, unknown> = {}): string {
  const base = WORDS[name] ?? (isDelete(name) ? `Delete (${name.replace(/^[a-z]+_/, '').replace(/_/g, ' ')})` : name.replace(/_/g, ' '))
  const label = ['name', 'title', 'email', 'phone', 'status', 'role'].map((k) => args[k]).find((v) => typeof v === 'string' && v.trim())
  return label ? `${base}: ${String(label).slice(0, 120)}` : base
}

/** Argument names whose values must never land in the audit trail or an approval card. */
const SECRET_KEY = /(token|secret|password|api[_-]?key|authorization|code|signing)/i

export function redactArgs(value: unknown, depth = 0): unknown {
  if (depth > 4) return '[deep]'
  if (Array.isArray(value)) return value.slice(0, 20).map((v) => redactArgs(v, depth + 1))
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = SECRET_KEY.test(k) ? '[redacted]' : redactArgs(v, depth + 1)
    return out
  }
  return typeof value === 'string' && value.length > 500 ? `${value.slice(0, 500)}…` : value
}
