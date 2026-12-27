// A tiny per-instance cache for things that are read on every request but change rarely (platform switches, SMS
// countries and sender IDs, who may use SMS). Entries expire after `ttlMs`; a failed load is never kept. It is
// best effort: each Worker instance has its own, so a change shows up everywhere within one TTL. Off under test so
// suites that fake the database keep seeing their own data.

export class TtlCache<T> {
  private readonly entries = new Map<string, { at: number; value: Promise<T> }>()

  constructor(
    private readonly ttlMs: number,
    private readonly enabled: () => boolean = () => process.env.NODE_ENV !== 'test',
    private readonly now: () => number = Date.now,
    private readonly maxEntries = 500,
  ) {}

  async get(key: string, load: () => Promise<T>): Promise<T> {
    if (!this.enabled()) return load()
    const hit = this.entries.get(key)
    if (hit && this.now() - hit.at < this.ttlMs) return hit.value
    const value = load()
    if (this.entries.size >= this.maxEntries) this.entries.delete(this.entries.keys().next().value as string)
    this.entries.set(key, { at: this.now(), value })
    // A failed load must not stick: the next call tries again.
    value.catch(() => {
      if (this.entries.get(key)?.value === value) this.entries.delete(key)
    })
    return value
  }

  delete(key: string): void {
    this.entries.delete(key)
  }

  clear(): void {
    this.entries.clear()
  }
}
