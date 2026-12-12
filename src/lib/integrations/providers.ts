// Provider definitions: what each connectable integration offers to staff in the inbox, on top of the tools the AI
// already gets from `integration_tools`. One place describes a provider's inbox actions (the form, which tool it
// runs, how its result is shown), so adding an integration means adding an entry here rather than touching the
// inbox. Pure data (no server imports) so the inbox UI and the API share it.
//
// An inbox action runs one of the provider's tools as the signed-in teammate (mode 'manual': it really runs, is
// logged in ai_tool_calls with who ran it, and needs no approval because a person pressed the button).

export type InboxFieldType = 'text' | 'textarea' | 'number' | 'date' | 'datetime' | 'duration' | 'boolean' | 'calendar'
/** Contact values a field can start with. */
export type InboxPrefill = 'contact_name' | 'contact_email' | 'contact_phone' | 'appointment_title' | 'today' | 'default_duration' | 'default_true'

export interface InboxField {
  name: string
  type: InboxFieldType
  required?: boolean
  prefill?: InboxPrefill
  /** Tool argument this field maps to (defaults to `name`). */
  arg?: string
  /** Starts hidden behind a "+ Add …" toggle (opens by itself when it has a value). */
  collapsed?: boolean
}

export interface InboxAction {
  key: string
  /** The provider tool it runs (integration_tools.name). */
  tool: string
  /** Shown as a button in the contact panel. Helpers (false) are only called from another action's form. */
  button: boolean
  fields: InboxField[]
  /** `link` = the result carries a URL to copy/open; `text` = show as is. */
  result: 'link' | 'text'
  /** After it runs, the details can be posted to the customer in the chat. */
  postsToChat?: 'booking' | 'payment'
  /** The form's rows of field names; `@freeTimes` is the free-times button. Fields not listed get a row of their own. */
  layout?: string[][]
}

export interface ProviderDefinition {
  kind: 'google_calendar' | 'paystack'
  inboxActions: InboxAction[]
}

export const PROVIDERS: ProviderDefinition[] = [
  {
    kind: 'google_calendar',
    inboxActions: [
      {
        key: 'book_now',
        tool: 'create_event',
        button: true,
        result: 'text',
        postsToChat: 'booking',
        fields: [
          { name: 'title', type: 'text', required: true, prefill: 'appointment_title' },
          { name: 'start', type: 'datetime', required: true },
          { name: 'duration_minutes', type: 'duration', prefill: 'default_duration' },
          { name: 'calendar_id', type: 'calendar' },
          { name: 'create_meet', type: 'boolean', prefill: 'default_true' },
          { name: 'customer_name', type: 'text', prefill: 'contact_name' },
          { name: 'customer_email', type: 'text', prefill: 'contact_email' },
          { name: 'notes', type: 'textarea', collapsed: true },
        ],
        layout: [['title'], ['start', 'duration_minutes', '@freeTimes'], ['calendar_id'], ['customer_name', 'customer_email'], ['create_meet'], ['notes']],
      },
      { key: 'check_times', tool: 'check_availability', button: false, result: 'text', fields: [{ name: 'date', type: 'date', required: true, prefill: 'today' }] },
    ],
  },
  {
    kind: 'paystack',
    inboxActions: [
      {
        key: 'payment_link',
        tool: 'create_payment_link',
        button: true,
        result: 'link',
        postsToChat: 'payment',
        fields: [
          { name: 'amount', type: 'number', required: true },
          { name: 'description', type: 'text', required: true },
          { name: 'customer_email', type: 'text', prefill: 'contact_email' },
          { name: 'customer_name', type: 'text', prefill: 'contact_name' },
          { name: 'customer_phone', type: 'text', prefill: 'contact_phone' },
          { name: 'generic', type: 'boolean' },
        ],
        layout: [['amount', 'description'], ['customer_email', 'customer_name'], ['customer_phone'], ['generic']],
      },
    ],
  },
]

export function providerFor(kind: string): ProviderDefinition | undefined {
  return PROVIDERS.find((p) => p.kind === kind)
}

export function inboxAction(kind: string, key: string): InboxAction | undefined {
  return providerFor(kind)?.inboxActions.find((a) => a.key === key)
}

/** Form values → tool arguments. Empty optional fields are dropped; numbers are parsed. */
export function buildArguments(action: InboxAction, values: Record<string, string>): { args: Record<string, unknown>; missing: string | null } {
  const args: Record<string, unknown> = {}
  for (const f of action.fields) {
    const raw = (values[f.name] ?? '').trim()
    if (!raw) {
      if (f.required) return { args, missing: f.name }
      continue
    }
    if (f.type === 'boolean') {
      if (raw === 'true') args[f.arg ?? f.name] = true
      continue
    }
    args[f.arg ?? f.name] = f.type === 'number' || f.type === 'duration' ? Number(raw) : raw
  }
  return { args, missing: null }
}
