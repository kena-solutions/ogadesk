// Shared plumbing for the `/bulk` endpoints: read a capped list, run each item on its own so one bad item
// does not fail the rest, and reply `{ summary, results }` (the same shape as `POST /contacts/import`).
import { badRequest } from '@/lib/api/v1/respond'
import { isUuid } from '@/lib/api/v1/pagination'
import { FeatureLockedError, PlanLimitError } from '@/lib/billing/entitlements'

export interface BulkResult {
  /** 1-based position in the request. */
  row: number
  id?: string
  status: string
  error?: string
}

export interface BulkReply {
  summary: Record<string, number>
  results: BulkResult[]
}

/** A non-empty array of at most `max` items, or a 400. */
export function bulkList(value: unknown, name: string, max: number): unknown[] {
  if (!Array.isArray(value) || value.length === 0) throw badRequest(`'${name}' must be a non-empty array`)
  if (value.length > max) throw badRequest(`'${name}' can hold at most ${max} items per call`)
  return value
}

/** `ids`: unique, valid-looking strings. Anything that is not a UUID is reported per item, not rejected. */
export function bulkIds(value: unknown, max: number): string[] {
  return [...new Set(bulkList(value, 'ids', max).map((v) => String(v)))]
}

export function summarize(results: BulkResult[]): BulkReply {
  const summary: Record<string, number> = { total: results.length }
  for (const r of results) summary[r.status] = (summary[r.status] ?? 0) + 1
  return { summary, results }
}

/** An error whose message is safe to show to the API caller for that item. */
export class BulkItemError extends Error {}

function itemError(err: unknown): string {
  if (err instanceof BulkItemError || err instanceof PlanLimitError || err instanceof FeatureLockedError) return err.message
  if (err instanceof Error && (err.name === 'ContactError' || err.name === 'FormError')) return err.message
  console.error('[api/v1/bulk] item failed:', err)
  return 'Internal error'
}

export async function runBulk<T>(
  items: T[],
  fn: (item: T) => Promise<{ id?: string; status: string }>,
  concurrency = 5,
): Promise<BulkReply> {
  const results: BulkResult[] = new Array(items.length)
  let next = 0
  const worker = async () => {
    while (next < items.length) {
      const i = next++
      try {
        results[i] = { row: i + 1, ...(await fn(items[i])) }
      } catch (err) {
        const id = (items[i] as { id?: unknown } | null)?.id
        results[i] = { row: i + 1, ...(typeof id === 'string' ? { id } : {}), status: 'failed', error: itemError(err) }
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker))
  return summarize(results)
}

/**
 * One statement for many ids (delete, or the same update on all). `write` returns the ids it actually touched
 * (it must filter by account); every other id is reported as not found. Sent in chunks to keep URLs short.
 */
export async function writeByIds(
  ids: string[],
  status: string,
  notFound: string,
  write: (chunk: string[]) => Promise<{ data: unknown; error: unknown }>,
): Promise<BulkReply> {
  const touched = new Set<string>()
  const broken = new Set<string>()
  const valid = ids.filter(isUuid)
  for (let i = 0; i < valid.length; i += 100) {
    const chunk = valid.slice(i, i + 100)
    const { data, error } = await write(chunk)
    if (error) {
      console.error('[api/v1/bulk] write failed:', error)
      chunk.forEach((id) => broken.add(id))
      continue
    }
    for (const row of (data ?? []) as { id: string }[]) touched.add(row.id)
  }
  return summarize(
    ids.map((id, i) =>
      touched.has(id)
        ? { row: i + 1, id, status }
        : { row: i + 1, id, status: 'failed', error: broken.has(id) ? 'Internal error' : notFound },
    ),
  )
}
