// Parameters of a transactional template: your own values, supplied by the API call that sends it, written
// {{param.order_id}} (or {{param.order_id | default: "your order"}}). Pure, so the editors and the sender agree.

export interface TemplateParam {
  key: string
  /** Shown in the preview and the test email. */
  sample: string
}

export const MAX_PARAMS = 20
export const MAX_PARAM_VALUE = 200
export const PARAM_KEY = /^[a-z][a-z0-9_]{0,31}$/

const SOURCE = '\\{\\{\\s*param\\.([a-z][a-z0-9_]{0,31})\\s*(?:\\|\\s*default:\\s*"([^"{}|\\\\<>\\r\\n]{0,40})"\\s*)?\\}\\}'

/** `{{param.order_id}}`, with an optional fallback that cannot break the tag. */
export function paramTag(key: string, fallback?: string): string {
  const safe = (fallback ?? '').replace(/["{}|\\\r\n<>]/g, '').trim().slice(0, 40)
  return safe ? `{{param.${key} | default: "${safe}"}}` : `{{param.${key}}}`
}

/** The inside or the whole of one parameter tag: its key and fallback; null when it is not one. */
export function parseParamTag(tag: string): { key: string; fallback: string } | null {
  const m = tag.trim().match(new RegExp(`^${SOURCE}$`)) ?? `{{${tag.trim()}}}`.match(new RegExp(`^${SOURCE}$`))
  return m ? { key: m[1]!, fallback: m[2] ?? '' } : null
}

const clip = (v: string, max: number) => v.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max)

/** The saved list, from whatever arrived: valid unique keys only, at most MAX_PARAMS. */
export function cleanParams(input: unknown): TemplateParam[] {
  if (!Array.isArray(input)) return []
  const seen = new Set<string>()
  const out: TemplateParam[] = []
  for (const raw of input) {
    const key = typeof raw?.key === 'string' ? raw.key.trim().toLowerCase() : ''
    if (!PARAM_KEY.test(key) || seen.has(key)) continue
    seen.add(key)
    out.push({ key, sample: clip(typeof raw.sample === 'string' ? raw.sample : '', 80) })
    if (out.length >= MAX_PARAMS) break
  }
  return out
}

/** The keys of the parameters written in these texts, once each, in order. */
export function paramKeysIn(...texts: string[]): string[] {
  const keys: string[] = []
  for (const text of texts) for (const m of text.matchAll(new RegExp(SOURCE, 'g'))) if (!keys.includes(m[1]!)) keys.push(m[1]!)
  return keys
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/**
 * Fills the parameter tags. A missing or empty value uses the tag's fallback, else nothing. Values lose control
 * characters and are cut at MAX_PARAM_VALUE; `html` escapes them for an email.
 */
export function fillParams(text: string, values: Record<string, unknown>, opts: { html?: boolean } = {}): string {
  return text.replace(new RegExp(SOURCE, 'g'), (_t, key: string, fallback?: string) => {
    const v = values[key]
    const value = typeof v === 'string' || typeof v === 'number' ? clip(String(v), MAX_PARAM_VALUE) : ''
    const out = value || fallback || ''
    return opts.html ? esc(out) : out
  })
}

/** Preview and test values: each declared parameter's sample. */
export const sampleParams = (params: TemplateParam[]): Record<string, string> => Object.fromEntries(params.map((p) => [p.key, p.sample]))

/** Declared parameters the caller left out. Every declared parameter is required. */
export function missingParams(params: TemplateParam[], supplied: unknown): string[] {
  const given = supplied && typeof supplied === 'object' && !Array.isArray(supplied) ? (supplied as Record<string, unknown>) : {}
  return params.filter((p) => {
    const v = given[p.key]
    return !((typeof v === 'string' && v.trim()) || typeof v === 'number')
  }).map((p) => p.key)
}
