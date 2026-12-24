// The {{variables}} a template can use, and how they are written and filled in. Shared by the editors'
// picker, the preview and (later) the campaign sender, so they never disagree about what is allowed.

export const TEMPLATE_VARIABLES = ['name', 'first_name', 'email', 'phone'] as const
export type TemplateVariable = (typeof TEMPLATE_VARIABLES)[number]

/** `{{first_name}}` or `{{first_name | default: "there"}}`. The fallback is cleaned so it can never break the tag. */
export function variableTag(name: TemplateVariable, fallback?: string): string {
  const safe = (fallback ?? '').replace(/["{}|\\\r\n<>]/g, '').trim().slice(0, 40)
  return safe ? `{{${name} | default: "${safe}"}}` : `{{${name}}}`
}

/** One variable tag, with an optional fallback. The fallback cannot hold braces, bars, quotes or angle brackets. */
export const VARIABLE_TAG_SOURCE = '\\{\\{\\s*(name|first_name|email|phone)\\s*(?:\\|\\s*default:\\s*"([^"{}|\\\\<>\\r\\n]{0,40})"\\s*)?\\}\\}'
const TAG = new RegExp(VARIABLE_TAG_SOURCE, 'g')

/** Fills the known variables; an empty value uses the fallback, else nothing. Other text is left alone. */
export function fillVariables(text: string, values: Partial<Record<TemplateVariable, string>>): string {
  return text.replace(TAG, (_, name: TemplateVariable, fallback?: string) => (values[name]?.trim() ? values[name]! : (fallback ?? '')))
}

export const SAMPLE_CONTACT: Record<TemplateVariable, string> = { name: 'Amina Wanjiru', first_name: 'Amina', email: 'amina@example.com', phone: '+254700000000' }
