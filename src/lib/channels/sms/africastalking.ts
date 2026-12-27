import type { SupabaseClient } from '@supabase/supabase-js'

import { metaValue } from '@/lib/platform-config'

// ============================================================
// Africa's Talking (AT): sending. The key, username and base URL are saved in the admin console
// (Platform settings → SMS); nothing about the account is written in code. Request and answer shapes follow
// AT's Bulk SMS page: POST to the saved send address (https://api.africastalking.com/version1/messaging/bulk), headers apiKey / Accept / Content-Type, body
// username, message, senderId, phoneNumbers[]; the answer lists SMSMessageData.Recipients[] with statusCode,
// number, status, cost ("KES 0.8000") and messageId.
// ============================================================

const TIMEOUT_MS = 20_000

export class AtError extends Error {
  constructor(
    message: string,
    /** HTTP status; 0 = no answer. */
    readonly status: number,
  ) {
    super(message)
    this.name = 'AtError'
  }
}

export interface AtRecipient {
  statusCode: number
  number: string
  status: string
  cost: string
  messageId: string
}

/** What AT's per-recipient status code means for us. */
export type AtVerdict =
  | { kind: 'accepted' }
  /** This recipient can never be sent this text (bad number, blocked, carrier refusal). `optOut` = they are on a do-not-disturb or block list. */
  | { kind: 'rejected'; reason: string; optOut: boolean }
  /** Our own AT account is the problem (no balance, risk hold): nothing is the customer's fault, try again later. */
  | { kind: 'account'; reason: string }
  /** AT could not take it now: it was not sent, try again later. */
  | { kind: 'retry'; reason: string }

const REJECTED: Record<number, { reason: string; optOut: boolean }> = {
  402: { reason: 'The sender ID is not valid', optOut: false },
  403: { reason: 'The phone number is not valid', optOut: false },
  404: { reason: 'This kind of number cannot get text messages', optOut: false },
  406: { reason: 'This number has blocked messages', optOut: true },
  407: { reason: 'The network could not be reached', optOut: false },
  409: { reason: 'This number is on a do-not-disturb list', optOut: true },
  502: { reason: 'The network refused the message', optOut: false },
}

export function verdictFor(statusCode: number): AtVerdict {
  if (statusCode === 100 || statusCode === 101 || statusCode === 102) return { kind: 'accepted' }
  if (statusCode === 405) return { kind: 'account', reason: 'The SMS account has no balance' }
  if (statusCode === 401) return { kind: 'account', reason: 'The SMS account is on hold' }
  if (statusCode === 500 || statusCode === 501) return { kind: 'retry', reason: 'The SMS service could not take the message' }
  const known = REJECTED[statusCode]
  return { kind: 'rejected', reason: known?.reason ?? `Not sent (code ${statusCode})`, optOut: known?.optOut ?? false }
}

/** "KES 0.8000" → { currency: 'KES', amount: 0.8 }; null when it is not in that shape. */
export function parseCost(cost: string | null | undefined): { currency: string; amount: number } | null {
  const m = /^\s*([A-Za-z]{3})\s+([0-9]+(?:\.[0-9]+)?)\s*$/.exec(cost ?? '')
  return m ? { currency: m[1]!.toUpperCase(), amount: Number(m[2]) } : null
}

export interface AtClient {
  /** One message to one or more numbers (E.164 with +). */
  send(input: { message: string; senderId: string; to: string[] }): Promise<AtRecipient[]>
}

/**
 * The address texts are POSTed to, exactly as saved in the admin console (the full send address, so another provider
 * is just another value). An address saved before that, a bare host or one ending in /version1, gets AT's
 * /messaging/bulk path added instead of failing.
 */
export function sendAddress(saved: string): string {
  const url = saved.trim().replace(/\/+$/, '')
  return /^https?:\/\/[^/]+(\/version1)?$/i.test(url) ? `${url.replace(/\/version1$/i, '')}/version1/messaging/bulk` : url
}

export function atClient(config: { apiKey: string; username: string; baseUrl: string }, fetcher: typeof fetch = fetch): AtClient {
  const base = sendAddress(config.baseUrl)
  return {
    async send({ message, senderId, to }) {
      let res: Response
      try {
        res = await fetcher(base, {
          method: 'POST',
          headers: { apiKey: config.apiKey, Accept: 'application/json', 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: config.username, message, senderId, phoneNumbers: to }),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        })
      } catch (err) {
        throw new AtError(err instanceof Error ? err.message : 'No answer from the SMS service', 0)
      }
      if (!res.ok) throw new AtError(`The SMS service answered ${res.status}`, res.status)
      const json = (await res.json().catch(() => null)) as { SMSMessageData?: { Recipients?: AtRecipient[] } } | null
      const recipients = json?.SMSMessageData?.Recipients
      if (!Array.isArray(recipients)) throw new AtError('The SMS service answered in a way we could not read', 0)
      return recipients
    },
  }
}

/** The platform's AT account from the admin console; null while SMS is not set up or switched off. */
export async function platformAt(db: SupabaseClient): Promise<AtClient | null> {
  const [on, apiKey, username, baseUrl] = await Promise.all(
    (['SMS_ENABLED', 'AT_API_KEY', 'AT_USERNAME', 'AT_BASE_URL'] as const).map((k) => metaValue(k, db).catch(() => undefined)),
  )
  if (on !== 'on' || !apiKey || !username || !baseUrl) return null
  return atClient({ apiKey, username, baseUrl })
}
