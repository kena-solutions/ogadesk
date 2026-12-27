// What the browser knows about SMS for this workspace, fetched once and shared by every screen that needs it
// (Broadcasts, the new-broadcast picker, the dashboard hint, the credits bar). Kept in memory and in
// sessionStorage, so moving between pages shows the last answer at once while a fresh one loads quietly.

export interface SmsStatus {
  /** SMS can be used in this workspace (the info route answered 200). */
  offered: boolean
  balance: number
  free: number
  claimable: number
  sender: { id: string; value: string; kind: string } | null
  creditsPerPart: number
}

export const NOT_OFFERED: SmsStatus = { offered: false, balance: 0, free: 0, claimable: 0, sender: null, creditsPerPart: 1 }

const KEY = 'ogadesk:sms-status'
const keyFor = (accountId: string) => `${KEY}:${accountId}`
const FRESH_MS = 5 * 60_000

type Listener = () => void
const listeners = new Set<Listener>()
let current: SmsStatus | null = null
let loadedAt = 0
let inflight: Promise<SmsStatus> | null = null
let owner = ''

/** The saved answer belongs to one workspace: switching workspace starts clean. */
function scope(accountId: string): void {
  if (owner === accountId) return
  owner = accountId
  current = null
  loadedAt = 0
  inflight = null
}

function read(): void {
  if (current || typeof window === 'undefined') return
  try {
    const raw = window.sessionStorage.getItem(keyFor(owner))
    if (!raw) return
    const saved = JSON.parse(raw) as { at?: number; status?: SmsStatus }
    if (saved.status && typeof saved.at === 'number') {
      current = saved.status
      loadedAt = saved.at
    }
  } catch {
    /* no saved answer */
  }
}

function publish(status: SmsStatus): void {
  current = status
  loadedAt = Date.now()
  try {
    window.sessionStorage.setItem(keyFor(owner), JSON.stringify({ at: loadedAt, status }))
  } catch {
    /* storage is full or off: the in-memory copy still works */
  }
  listeners.forEach((l) => l())
}

/** Ask the server (one request at a time, however many screens ask). A network failure keeps the last answer. */
export function refreshSmsStatus(accountId: string): Promise<SmsStatus> {
  scope(accountId)
  if (inflight) return inflight
  inflight = fetch('/api/channels/sms/info', { cache: 'no-store' })
    .then(async (r): Promise<SmsStatus> => {
      if (r.status === 403 || r.status === 401) return NOT_OFFERED
      if (!r.ok) throw new Error(String(r.status))
      const d = (await r.json()) as Partial<SmsStatus>
      return { ...NOT_OFFERED, ...d, offered: true }
    })
    .then((s) => {
      publish(s)
      return s
    })
    .catch(() => current ?? NOT_OFFERED)
    .finally(() => {
      inflight = null
    })
  return inflight
}

/** The last known status, and whether it is old enough to ask again. */
export function snapshotSmsStatus(accountId: string): SmsStatus | null {
  scope(accountId)
  read()
  return current
}

export function smsStatusIsStale(accountId: string): boolean {
  scope(accountId)
  return !current || Date.now() - loadedAt > FRESH_MS
}

export function subscribeSmsStatus(l: Listener): () => void {
  listeners.add(l)
  return () => {
    listeners.delete(l)
  }
}

/** Forget the saved answer (tests, and after the workspace changes country or buys credits). */
export function resetSmsStatus(accountId?: string): void {
  if (accountId) scope(accountId)
  current = null
  loadedAt = 0
  inflight = null
  try {
    window.sessionStorage.removeItem(keyFor(owner))
  } catch {
    /* nothing to remove */
  }
}
