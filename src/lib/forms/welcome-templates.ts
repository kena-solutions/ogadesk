/**
 * The templates a form's welcome message can use. A template belongs to one
 * number's WhatsApp account, so once the form sends from a chosen number only
 * that number's (and untied) templates are offered. With no number chosen each
 * name and language is listed once, with the numbers that have it.
 */
export function welcomeTemplateOptions<T extends { name: string; language: string; configId: string | null }>(
  templates: T[],
  connections: { id: string; name: string }[],
  configId: string | undefined,
): (T & { numbers: string })[] {
  const usable = configId ? templates.filter((t) => !t.configId || t.configId === configId) : templates
  const byKey = new Map<string, { template: T; names: Set<string> }>()
  for (const t of usable) {
    const key = `${t.name}|${t.language}`
    const entry = byKey.get(key) ?? { template: t, names: new Set<string>() }
    const name = connections.find((c) => c.id === t.configId)?.name
    if (name) entry.names.add(name)
    byKey.set(key, entry)
  }
  const label = !configId && connections.length > 1
  return [...byKey.values()].map(({ template, names }) => ({ ...template, numbers: label ? [...names].join(', ') : '' }))
}
