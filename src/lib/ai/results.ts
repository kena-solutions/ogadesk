// What the AI agents achieve. The database function ai_agent_results (migration 153) classifies each chat the AI
// touched as resolved / handed off / open; this turns its rows into the numbers people read (rates, hours saved,
// cost per resolved chat) and a CSV. Pure and client-safe.

export interface AgentResultRow {
  agent_id: string | null
  handled: number
  resolved: number
  handed_off: number
  open: number
  reasons: Record<string, number>
  nudges: number
  actions: Record<string, number>
  up: number
  down: number
  tokens: number
  cost_usd: number
}

export interface AiResults {
  minutes_per_chat: number
  agents: AgentResultRow[]
  /** One point per day (UTC) for the chart. */
  series: { day: string; resolved: number; handed_off: number }[]
}

export interface ResultsTotals {
  handled: number
  resolved: number
  handedOff: number
  open: number
  /** Share of finished chats (resolved + handed off) the AI resolved on its own, 0-100. null = nothing finished yet. */
  resolutionRate: number | null
  handoffRate: number | null
  hoursSaved: number
  /** USD per resolved chat on OgaDesk AI; null when nothing was resolved or no platform cost was recorded. */
  costPerResolved: number | null
  actions: number
}

export const DEFAULT_MINUTES_PER_CHAT = 5
export const MIN_MINUTES_PER_CHAT = 1
export const MAX_MINUTES_PER_CHAT = 240

const n = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)

/** Rates and savings over a set of agent rows (all agents, or one). */
export function summarizeResults(agents: AgentResultRow[], minutesPerChat: number): ResultsTotals {
  let handled = 0
  let resolved = 0
  let handedOff = 0
  let open = 0
  let cost = 0
  let actions = 0
  for (const a of agents) {
    handled += n(a.handled)
    resolved += n(a.resolved)
    handedOff += n(a.handed_off)
    open += n(a.open)
    cost += n(a.cost_usd)
    for (const v of Object.values(a.actions ?? {})) actions += n(v)
  }
  const finished = resolved + handedOff
  const minutes = minutesPerChat >= MIN_MINUTES_PER_CHAT ? minutesPerChat : DEFAULT_MINUTES_PER_CHAT
  return {
    handled,
    resolved,
    handedOff,
    open,
    resolutionRate: finished > 0 ? Math.round((resolved / finished) * 100) : null,
    handoffRate: finished > 0 ? Math.round((handedOff / finished) * 100) : null,
    hoursSaved: Math.round(((resolved * minutes) / 60) * 10) / 10,
    costPerResolved: resolved > 0 && cost > 0 ? cost / resolved : null,
    actions,
  }
}

/** Validate the "minutes per chat" assumption; null when it is not a whole number in range. */
export function parseMinutesPerChat(raw: unknown): number | null {
  const v = typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : raw
  if (typeof v !== 'number' || !Number.isInteger(v)) return null
  return v >= MIN_MINUTES_PER_CHAT && v <= MAX_MINUTES_PER_CHAT ? v : null
}

function csvCell(v: string | number): string {
  const s = String(v)
  // A leading = + - @ would run as a formula in a spreadsheet.
  const safe = /^[=+\-@]/.test(s) && typeof v === 'string' ? `'${s}` : s
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}

/** The per-agent table as CSV. `nameOf` turns an agent id into its name. */
export function resultsCsv(results: AiResults, nameOf: (id: string | null) => string): string {
  const head = ['Agent', 'Chats handled', 'Resolved by AI', 'Handed off', 'Still open', 'Resolution rate %', 'Hours saved', 'Nudges sent', 'Actions', 'Thumbs up', 'Thumbs down', 'Tokens', 'Cost USD']
  const rows = results.agents.map((a) => {
    const t = summarizeResults([a], results.minutes_per_chat)
    return [nameOf(a.agent_id), a.handled, a.resolved, a.handed_off, a.open, t.resolutionRate ?? '', t.hoursSaved, a.nudges, t.actions, a.up, a.down, a.tokens, Math.round(n(a.cost_usd) * 10000) / 10000]
  })
  return [head, ...rows].map((r) => r.map(csvCell).join(',')).join('\n')
}
