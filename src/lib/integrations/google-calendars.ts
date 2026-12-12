// The calendars a connected Google account can book into. Only writable ones (owner / writer) are offered; when there is
// just one, the UI shows no picker at all.

export interface CalendarChoice {
  id: string
  name: string
  primary: boolean
}

/** A calendar of the connected account with what the person may do to it. */
export interface CalendarEntry extends CalendarChoice {
  role: 'owner' | 'writer' | 'reader' | 'freeBusyReader'
  /** Events can be added (owner / writer). */
  canWrite: boolean
  /** Can be renamed or deleted: the person owns it and it is not their primary calendar. */
  canManage: boolean
  color: string | null
}

/** Google's calendarList.list payload -> every calendar (any access), primary first, then by name. */
export function allCalendars(json: unknown): CalendarEntry[] {
  const items = (json as { items?: unknown })?.items
  if (!Array.isArray(items)) return []
  const out: CalendarEntry[] = []
  for (const raw of items) {
    const c = raw as { id?: unknown; summary?: unknown; summaryOverride?: unknown; primary?: unknown; accessRole?: unknown; deleted?: unknown; backgroundColor?: unknown }
    if (typeof c.id !== 'string' || !c.id || c.deleted === true) continue
    const role = c.accessRole === 'owner' || c.accessRole === 'writer' || c.accessRole === 'reader' ? c.accessRole : 'freeBusyReader'
    const name = typeof c.summaryOverride === 'string' && c.summaryOverride ? c.summaryOverride : typeof c.summary === 'string' && c.summary ? c.summary : c.id
    const primary = c.primary === true
    out.push({
      id: c.id,
      name,
      primary,
      role,
      canWrite: role === 'owner' || role === 'writer',
      canManage: role === 'owner' && !primary,
      color: typeof c.backgroundColor === 'string' ? c.backgroundColor : null,
    })
  }
  return out.sort((a, b) => Number(b.primary) - Number(a.primary) || a.name.localeCompare(b.name))
}

/** Google's calendarList.list payload -> writable calendars, primary first, then by name. */
export function writableCalendars(json: unknown): CalendarChoice[] {
  const items = (json as { items?: unknown })?.items
  if (!Array.isArray(items)) return []
  const out: CalendarChoice[] = []
  for (const raw of items) {
    const c = raw as { id?: unknown; summary?: unknown; summaryOverride?: unknown; primary?: unknown; accessRole?: unknown; deleted?: unknown }
    if (typeof c.id !== 'string' || !c.id || c.deleted === true) continue
    if (c.accessRole !== 'owner' && c.accessRole !== 'writer') continue
    const name = typeof c.summaryOverride === 'string' && c.summaryOverride ? c.summaryOverride : typeof c.summary === 'string' && c.summary ? c.summary : c.id
    out.push({ id: c.id, name, primary: c.primary === true })
  }
  return out.sort((a, b) => Number(b.primary) - Number(a.primary) || a.name.localeCompare(b.name))
}
