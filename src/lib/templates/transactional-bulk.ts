import type { SupabaseClient } from '@supabase/supabase-js'

import { sendTransactionalEmail, sendTransactionalSms, TransactionalError, type TransactionalResult } from './transactional'

// One transactional email or SMS template to many people in one API call. Every recipient goes through the same
// function as a single send, so the checks, credits and delivery webhooks are the same, and one bad recipient never
// stops the rest.

export const MAX_BULK_RECIPIENTS = 100
const PARALLEL = 5

export interface BulkRecipient {
  to: string
  params?: Record<string, unknown>
  contact_id?: string
}

export interface BulkSendRow {
  /** 1-based position in `recipients`. */
  row: number
  to: string
  status: 'sent' | 'unconfirmed' | 'duplicate' | 'failed'
  message_id?: string
  parts?: number
  credits?: number
  code?: string
  error?: string
}

export interface BulkSendReply {
  summary: Record<string, number>
  results: BulkSendRow[]
}

const record = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})

/** The same request sent again with the same key must not send twice: each recipient gets its own slot. */
async function recipientKey(key: string, row: number, to: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify([key, row, to.toLowerCase()])))
  return `bulk:${[...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')}`
}

export async function sendTransactionalBulk(
  db: SupabaseClient,
  accountId: string,
  input: { channel: 'email' | 'sms'; template: unknown; from?: string; recipients: unknown[]; idempotencyKey?: string },
): Promise<BulkSendReply> {
  const send = input.channel === 'email' ? sendTransactionalEmail : sendTransactionalSms
  const template = record(input.template)
  const shared = record(template.params)
  const results: BulkSendRow[] = new Array(input.recipients.length)

  const one = async (i: number) => {
    const row = i + 1
    const given = record(input.recipients[i])
    const to = typeof given.to === 'string' ? given.to.trim() : ''
    try {
      if (!to) throw new TransactionalError('bad_request', "'to' is required", 400)
      if (given.contact_id !== undefined && typeof given.contact_id !== 'string') throw new TransactionalError('bad_request', "'contact_id' must be a contact id", 400)
      const out: TransactionalResult = await send(db, accountId, {
        to,
        template: { id: template.id, params: { ...shared, ...record(given.params) } },
        from: input.from,
        contactId: given.contact_id as string | undefined,
        idempotencyKey: input.idempotencyKey ? await recipientKey(input.idempotencyKey, row, to) : undefined,
      })
      results[i] = {
        row,
        to: out.to,
        status: out.duplicate ? 'duplicate' : out.status,
        ...(out.message_id ? { message_id: out.message_id } : {}),
        ...(out.parts !== undefined && !out.duplicate ? { parts: out.parts, credits: out.credits } : {}),
      }
    } catch (err) {
      const known = err instanceof TransactionalError
      if (!known) console.error('[api/v1/messages/bulk] send failed:', err)
      results[i] = { row, to, status: 'failed', code: known ? err.code : 'internal', error: known ? err.message : 'Internal error' }
    }
  }

  let next = 0
  const worker = async () => {
    while (next < input.recipients.length) await one(next++)
  }
  await Promise.all(Array.from({ length: Math.min(PARALLEL, input.recipients.length) }, worker))

  const summary: Record<string, number> = { total: results.length }
  for (const r of results) summary[r.status] = (summary[r.status] ?? 0) + 1
  return { summary, results }
}
