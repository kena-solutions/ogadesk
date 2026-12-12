import type { SupabaseClient } from '@supabase/supabase-js'
import { parseInternationalPhone } from '@/lib/whatsapp/phone-utils'
import { isUuid } from '@/lib/api/v1/pagination'

// Which WhatsApp number does an API call mean? Integrators name it by the number itself (`from`, "+2348127216323"),
// the thing they already know, or by `whatsapp_config_id` (the id `GET /channels` returns). Both end up as one
// connection id here. Neither given -> null, and the existing "only one number? use it, else ask" rule applies.

export type ConnectionRef =
  | { ok: true; id: string | null }
  | { ok: false; code: 'bad_request'; message: string }

const digits = (s: string | null | undefined) => (s ?? '').replace(/\D/g, '')

export async function resolveConnectionRef(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: SupabaseClient<any>,
  accountId: string,
  input: { id?: unknown; from?: unknown },
): Promise<ConnectionRef> {
  const fail = (message: string): ConnectionRef => ({ ok: false, code: 'bad_request', message })

  let id: string | null = null
  if (input.id != null) {
    if (typeof input.id !== 'string' || !input.id || !isUuid(input.id)) return fail("'whatsapp_config_id' must be a valid id")
    id = input.id
  }
  let fromDigits: string | null = null
  if (input.from != null) {
    const parsed = typeof input.from === 'string' ? parseInternationalPhone(input.from) : null
    if (!parsed) return fail("'from' must be one of your WhatsApp numbers in international format with a leading + (e.g. +14155550123)")
    fromDigits = parsed
  }
  if (!id && !fromDigits) return { ok: true, id: null }

  const { data, error } = await db
    .from('whatsapp_config')
    .select('id, display_phone_number')
    .eq('account_id', accountId)
    .order('created_at', { ascending: true })
  if (error) return fail('Could not look up your WhatsApp numbers')
  const rows = (data ?? []) as { id: string; display_phone_number: string | null }[]

  const byFrom = fromDigits ? rows.find((r) => digits(r.display_phone_number) === fromDigits) : undefined
  if (fromDigits && !byFrom) {
    const have = rows.map((r) => r.display_phone_number).filter(Boolean)
    return fail(`'from' does not match a WhatsApp number on this workspace${have.length ? `. Your numbers: ${have.join(', ')}` : ''}`)
  }
  if (id && !rows.some((r) => r.id === id)) return fail('whatsapp_config_id does not match a WhatsApp number on this workspace')
  if (id && byFrom && byFrom.id !== id) return fail("'from' and 'whatsapp_config_id' point to different numbers; pass only one")
  return { ok: true, id: id ?? byFrom!.id }
}
