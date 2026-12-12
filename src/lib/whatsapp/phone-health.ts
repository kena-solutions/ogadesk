export type QualityRating = 'GREEN' | 'YELLOW' | 'RED' | 'UNKNOWN'

export type MessagingLimit =
  | { kind: 'tier'; perDay: number }
  | { kind: 'unlimited' }

export interface PhoneHealth {
  state: 'connected' | 'disconnected' | 'unavailable'
  displayPhoneNumber: string | null
  quality: QualityRating
  limit: MessagingLimit | null
}

export function parseQualityRating(raw: string | null | undefined): QualityRating {
  const value = (raw ?? '').toUpperCase()
  return value === 'GREEN' || value === 'YELLOW' || value === 'RED' ? value : 'UNKNOWN'
}

export function parseMessagingLimit(raw: string | null | undefined): MessagingLimit | null {
  if (!raw) return null
  const value = raw.toUpperCase()
  if (value.includes('UNLIMITED')) return { kind: 'unlimited' }
  const match = /^TIER_(\d+)(K)?$/.exec(value)
  if (!match) return null
  const perDay = Number(match[1]) * (match[2] ? 1000 : 1)
  return Number.isFinite(perDay) && perDay > 0 ? { kind: 'tier', perDay } : null
}

/** One WhatsApp number of the workspace and how it is doing. */
export interface NumberHealth extends PhoneHealth {
  id: string
  /** What people call it: label, business name or phone. */
  name: string
}

export interface HealthSummary {
  /** none: nothing connected; ok: all healthy; attention: a number has low/medium quality; unknown: some could not be checked. */
  state: 'none' | 'ok' | 'attention' | 'unknown'
  /** The worst quality among numbers that could be checked. */
  worst: QualityRating
  connected: number
  total: number
  attention: number
  unavailable: number
}

const QUALITY_RANK: Record<QualityRating, number> = { UNKNOWN: 0, GREEN: 1, YELLOW: 2, RED: 3 }

/** Roll several numbers up into one status for the dashboard chip. "Couldn't check" is neutral, not alarming. */
export function summarizeHealth(numbers: NumberHealth[]): HealthSummary {
  const connected = numbers.filter((n) => n.state !== 'disconnected')
  const checked = connected.filter((n) => n.state === 'connected')
  const unavailable = connected.filter((n) => n.state === 'unavailable').length
  const attention = checked.filter((n) => n.quality === 'YELLOW' || n.quality === 'RED').length
  const worst = checked.reduce<QualityRating>((w, n) => (QUALITY_RANK[n.quality] > QUALITY_RANK[w] ? n.quality : w), 'UNKNOWN')
  const state: HealthSummary['state'] =
    connected.length === 0 ? 'none' : attention > 0 ? 'attention' : unavailable > 0 ? 'unknown' : 'ok'
  return { state, worst, connected: connected.length, total: numbers.length, attention, unavailable }
}
