// Which of the ~150 workspace tools the model sees on a given turn. Sending all of them wastes tokens and confuses
// smaller models, so each turn gets the core tools plus the domains the message (or the page the person is on) points at,
// and the model can ask for another domain with find_tools. Pure, no I/O.

export type ToolDomain = 'contacts' | 'inbox' | 'forms' | 'ai' | 'automations' | 'flows' | 'pipelines' | 'broadcasts' | 'workspace' | 'data'

const DOMAIN_OF: Array<[RegExp, ToolDomain]> = [
  [/(^|_)(ai_agent|ai_agents|knowledge|integrations|ai_tool_calls|ai_usage|set_conversation_agent|agent_templates)(_|$)/, 'ai'],
  [/(^|_)(forms?|form_submissions|held_leads|submit_form_lead|forms_reference)(_|$)/, 'forms'],
  [/(^|_)(automations?|automation_reference)(_|$)/, 'automations'],
  [/(^|_)(flows?|flow_reference)(_|$)/, 'flows'],
  [/(^|_)(pipelines?|deals?)(_|$)/, 'pipelines'],
  [/(^|_)(broadcasts?|templates?)(_|$)/, 'broadcasts'],
  [/(^|_)(conversations?|messages?)(_|$)/, 'inbox'],
  [/(^|_)(contacts?|tags?|segments?|filter_contacts)(_|$)/, 'contacts'],
  [/(^|_)(tables?|table_rows?|custom_fields?|custom_data_reference)(_|$)/, 'data'],
  [/(^|_)(workspace|workspaces|team_members|member|member_role|invitations?|api_keys?|api_key|webhooks?|plan|plans|usage|verifications?|verification)(_|$)/, 'workspace'],
]

/** Always available, whatever the topic. */
export const CORE_TOOLS = new Set(['whoami', 'get_workspace', 'get_plan', 'get_usage', 'get_playbook'])

export function domainOf(toolName: string): ToolDomain | null {
  if (CORE_TOOLS.has(toolName)) return null
  for (const [re, d] of DOMAIN_OF) if (re.test(toolName)) return d
  return null
}

const KEYWORDS: Array<[RegExp, ToolDomain]> = [
  [/\b(ai agent|agents?|chatbot|bot|knowledge|persona|auto.?repl)/i, 'ai'],
  [/\b(forms?|lead capture|waitlist|survey|feedback|widget|live chat)\b/i, 'forms'],
  [/\b(automations?|auto.?respond|trigger|workflow|follow.?up)/i, 'automations'],
  [/\b(flows?|menu|journey)\b/i, 'flows'],
  [/\b(pipelines?|deals?|stages?|opportunit)/i, 'pipelines'],
  [/\b(broadcasts?|campaigns?|templates?|blast|promo)/i, 'broadcasts'],
  [/\b(inbox|conversations?|messages?|chats?|reply|replies|unread)/i, 'inbox'],
  [/\b(contacts?|customers?|leads?|tags?|segments?|audience|import)/i, 'contacts'],
  [/\b(tables?|custom fields?|fields?|records?)\b/i, 'data'],
  [/\b(teams?|teammates?|invite|members?|roles?|settings?|workspace|webhooks?|api keys?|plan|billing|usage|timezone|currency|verification|otp)/i, 'workspace'],
]

const PAGE_DOMAIN: Array<[RegExp, ToolDomain]> = [
  [/^\/forms/, 'forms'], [/^\/flows/, 'flows'], [/^\/automations/, 'automations'], [/^\/agents/, 'ai'], [/^\/pipelines/, 'pipelines'],
  [/^\/broadcasts/, 'broadcasts'], [/^\/inbox/, 'inbox'], [/^\/contacts/, 'contacts'], [/^\/settings/, 'workspace'],
]

/** Domains to load for this turn from the message and the current page. Falls back to the common ones. */
export function domainsFor(message: string, pathname?: string | null): Set<ToolDomain> {
  const out = new Set<ToolDomain>()
  for (const [re, d] of KEYWORDS) if (re.test(message)) out.add(d)
  if (pathname) for (const [re, d] of PAGE_DOMAIN) if (re.test(pathname)) out.add(d)
  if (out.size === 0) { out.add('contacts'); out.add('inbox') }
  return out
}

export const ALL_DOMAINS: ToolDomain[] = ['contacts', 'inbox', 'forms', 'ai', 'automations', 'flows', 'pipelines', 'broadcasts', 'workspace', 'data']

/** Where to send the person after something was created or opened, from the tool and its result. */
export function linkFor(toolName: string, result: unknown): string | null {
  const data = result && typeof result === 'object' ? ((result as { data?: unknown }).data ?? result) : null
  const id = data && typeof data === 'object' ? (data as { id?: unknown }).id : null
  const sid = typeof id === 'string' ? id : null
  if (/^(create|get|update)_form$/.test(toolName)) return sid ? `/forms/${sid}` : '/forms'
  if (/^(create|get|update)_flow$|^set_flow_status$/.test(toolName)) return sid ? `/flows/${sid}` : '/flows'
  if (/^(create|get|update)_automation$/.test(toolName)) return sid ? `/automations/${sid}` : '/automations'
  if (/_ai_agent$|knowledge/.test(toolName)) return '/agents'
  if (/pipeline|deal/.test(toolName)) return '/pipelines'
  if (/broadcast|template/.test(toolName)) return '/broadcasts'
  if (/invitation|member/.test(toolName)) return '/settings?tab=team'
  if (/(create|update)_contact|tag|segment/.test(toolName)) return '/contacts'
  return null
}
