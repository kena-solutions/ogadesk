/** The preferred sender when it is among the options, else the first of them (the default). */
export function preferSender<T extends { id: string }>(options: T[], preferredId?: string | null): T | null {
  return (preferredId ? options.find((s) => s.id === preferredId) : undefined) ?? options[0] ?? null
}
