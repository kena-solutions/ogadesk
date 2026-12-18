// Named share links of a form: each is a source / medium / campaign (+ optional term / content) combination.
// A lead is attributed to the link whose UTM values it arrived with, so Results can say "Instagram bio" instead of
// a raw source. Values are matched by text (not id): deleting a value from the workspace library never breaks a link.

export const UTM_FIELDS = ['source', 'medium', 'campaign', 'term', 'content'] as const
export type UtmField = (typeof UTM_FIELDS)[number]

export interface ShareLink {
  id: string
  name: string
  source?: string
  medium?: string
  campaign?: string
  term?: string
  content?: string
}

export const DEFAULT_LINK_ID = 'default'
export const OTHER_LINK_ID = 'other'

const norm = (v: unknown) => (typeof v === 'string' ? v.trim().toLowerCase() : '')

/** The UTM params a link adds to the form URL. */
export function linkParams(link: Partial<Record<UtmField, string>>): [string, string][] {
  return UTM_FIELDS.flatMap((k) => (link[k]?.trim() ? [[`utm_${k}`, link[k]!.trim()] as [string, string]] : []))
}

/** "https://x/f/abc" + a link's UTMs. */
export function linkUrl(base: string, link: Partial<Record<UtmField, string>> | null | undefined): string {
  if (!link) return base
  const p = new URLSearchParams(linkParams(link))
  const q = p.toString()
  return q ? `${base}?${q}` : base
}

/**
 * Which link a lead came from: the most specific link whose set values all equal the lead's UTM; Default when the
 * lead had no source / medium / campaign at all; "other" when it had some that no link describes.
 */
export function matchLink(utm: Record<string, string> | null | undefined, links: ShareLink[]): { id: string; name: string | null } {
  const u = utm ?? {}
  const tagged = UTM_FIELDS.some((k) => norm(u[k]))
  if (!tagged) return { id: DEFAULT_LINK_ID, name: null }
  let best: ShareLink | null = null
  let bestScore = 0
  for (const l of links) {
    const set = UTM_FIELDS.filter((k) => norm(l[k]))
    if (set.length === 0 || !set.every((k) => norm(l[k]) === norm(u[k]))) continue
    if (set.length > bestScore) {
      best = l
      bestScore = set.length
    }
  }
  return best ? { id: best.id, name: best.name } : { id: OTHER_LINK_ID, name: null }
}

/** Lowercase, trimmed, at most 60 characters: how a library value is stored. */
export function cleanUtmValue(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, '-').slice(0, 60)
}

/** The embed snippets for a link: its UTMs as data-utm-* attributes (div / script) or query params (iframe). */
export function linkAttrs(link: Partial<Record<UtmField, string>> | null | undefined): string {
  return link ? linkParams(link).map(([k, v]) => ` data-${k.replace('_', '-')}="${v.replace(/"/g, '&quot;')}"`).join('') : ''
}
