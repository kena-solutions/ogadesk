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

/** What was said and done recently in the chat, so a short follow-up ("publish", "1", "do it now") keeps its context. */
export interface Recent {
  /** The person's last few messages, oldest first. */
  texts: string[]
  /** Names of the tools already used in this chat. */
  toolNames: string[]
}

/** Words that imply an area without naming it. */
const IMPLIED: Array<[RegExp, ToolDomain[]]> = [
  [/\b(publish|go live|live|activate|pause|unpublish)\b/i, ['forms', 'flows', 'automations']],
]

/** A reply that only points back at what was just discussed ("1", "yes", "do it now", "publish it"). */
export function isFollowUp(message: string): boolean {
  const words = message.trim().split(/\s+/).filter(Boolean)
  return words.length > 0 && words.length <= 4
}

function matched(text: string): Set<ToolDomain> {
  const out = new Set<ToolDomain>()
  for (const [re, d] of KEYWORDS) if (re.test(text)) out.add(d)
  for (const [re, ds] of IMPLIED) if (re.test(text)) ds.forEach((d) => out.add(d))
  return out
}

/**
 * Domains to load for this turn: what the message and the page point at, plus the areas already in play in this chat
 * (tools used so far; and, for a short follow-up, what the last few messages were about). Falls back to the common ones.
 */
export function domainsFor(message: string, pathname?: string | null, recent?: Recent): Set<ToolDomain> {
  const out = matched(message)
  if (pathname) for (const [re, d] of PAGE_DOMAIN) if (re.test(pathname)) out.add(d)
  for (const name of recent?.toolNames ?? []) { const d = domainOf(name); if (d) out.add(d) }
  if (recent && isFollowUp(message)) for (const text of recent.texts.slice(-3)) matched(text).forEach((d) => out.add(d))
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
