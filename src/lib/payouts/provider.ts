// ============================================================
// Payout PROVIDERS: who can list banks, check an account name and send money. Pure, no imports, so the
// admin API keeps a byte-identical copy (ogadesk-api/src/lib/payout-provider.ts, drift-tested).
//
// A provider is matched to a payment instance by `kind`, and uses that instance's keys. Adding one =
// one object in PAYOUT_PROVIDERS.
// ============================================================

export interface PayoutContext {
  config: Record<string, unknown>
  secrets: Record<string, string>
  /** Injectable for tests. */
  fetch: typeof fetch
}

export interface PayoutSupport {
  /** The one country this account can send to (ISO 3166-1 alpha-2). */
  country: string
  currency: string
  /** Can it look up the name on an account? */
  verify: boolean
}

export interface Bank {
  code: string
  name: string
  /** The provider's account type (e.g. nuban, ghipss, mobile_money), needed to send. */
  type: string
}

export type TransferStatus = 'success' | 'failed' | 'otp' | 'pending' | 'not_found'
export interface TransferState {
  status: TransferStatus
  /** The provider's id for the transfer; needed to finish one that waits for an OTP. */
  code?: string
  amount?: number
  currency?: string
  reason?: string
}

/** `rejected`: the provider answered and said no, so nothing happened. `unknown`: no clear answer. */
export class PayoutError extends Error {
  constructor(message: string, readonly outcome: 'rejected' | 'unknown', readonly status?: number) {
    super(message)
    this.name = 'PayoutError'
  }
}

export interface TransferInput {
  /** Our own unique id for this attempt. The provider will not pay the same reference twice. */
  reference: string
  /** Major units. */
  amount: number
  currency: string
  accountName: string
  accountNumber: string
  bankCode: string
  bankType: string
  reason: string
}

export interface PayoutProvider {
  kind: string
  /** null = this account cannot send payouts. */
  support(config: Record<string, unknown>): PayoutSupport | null
  listBanks(ctx: PayoutContext): Promise<Bank[]>
  resolveAccount(ctx: PayoutContext, account: { bankCode: string; accountNumber: string }): Promise<{ accountName: string }>
  send(ctx: PayoutContext, input: TransferInput): Promise<TransferState>
  /** Finish a transfer that waits for a one-time code. */
  finalize(ctx: PayoutContext, code: string, otp: string): Promise<TransferState>
  /** Ask the provider what happened to a reference. */
  check(ctx: PayoutContext, reference: string): Promise<TransferState>
}

// ---- Paystack ---------------------------------------------------------------------------------
// An account sends only within its own country and currency. Name checks: Nigeria and Ghana.
const PAYSTACK_API = 'https://api.paystack.co'
const PAYSTACK_PAYOUTS: Record<string, { currency: string; bankCountry: string; verify: boolean }> = {
  NG: { currency: 'NGN', bankCountry: 'nigeria', verify: true },
  GH: { currency: 'GHS', bankCountry: 'ghana', verify: true },
  ZA: { currency: 'ZAR', bankCountry: 'south africa', verify: false },
  KE: { currency: 'KES', bankCountry: 'kenya', verify: false },
}

async function paystack(ctx: PayoutContext, path: string, body?: unknown): Promise<{ data: unknown; next: string | null }> {
  const key = ctx.secrets.secret_key
  if (!key) throw new PayoutError('Paystack secret key is not configured', 'rejected', 401)
  let res: Response
  try {
    res = await ctx.fetch(`${PAYSTACK_API}${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(20_000),
    })
  } catch (e) {
    throw new PayoutError(`Paystack unreachable: ${e instanceof Error ? e.message : 'network error'}`, 'unknown')
  }
  const json = (await res.json().catch(() => null)) as { status?: boolean; message?: string; data?: unknown; meta?: { next?: string | null } } | null
  if (!res.ok || !json?.status) {
    // A 4xx with a readable answer is a definite "no"; anything else leaves the outcome open.
    const definite = !!json && res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429
    throw new PayoutError(`Paystack: ${json?.message ?? `HTTP ${res.status}`}`, definite ? 'rejected' : 'unknown', res.status)
  }
  return { data: json.data, next: json.meta?.next ?? null }
}

type PaystackTransfer = { status?: string; transfer_code?: string; amount?: number; currency?: string; reason?: string; gateway_response?: string }

export function paystackTransferStatus(status: string | undefined): TransferStatus {
  if (status === 'success') return 'success'
  if (status === 'otp') return 'otp'
  if (status === 'failed' || status === 'reversed' || status === 'abandoned' || status === 'blocked' || status === 'rejected') return 'failed'
  return 'pending'
}

const transferState = (d: PaystackTransfer): TransferState => ({
  status: paystackTransferStatus(d.status),
  code: d.transfer_code,
  amount: typeof d.amount === 'number' ? d.amount / 100 : undefined,
  currency: d.currency,
  reason: d.gateway_response,
})

const paystackPayouts: PayoutProvider = {
  kind: 'paystack',

  support(config) {
    const country = typeof config.merchant_country === 'string' ? config.merchant_country : 'NG'
    const p = PAYSTACK_PAYOUTS[country]
    return p ? { country, currency: p.currency, verify: p.verify } : null
  },

  async listBanks(ctx) {
    const s = paystackPayouts.support(ctx.config)
    if (!s) return []
    const base = `/bank?country=${encodeURIComponent(PAYSTACK_PAYOUTS[s.country]!.bankCountry)}&currency=${s.currency}&perPage=100&use_cursor=true`
    const seen = new Map<string, Bank>()
    let next: string | null = null
    for (let page = 0; page < 10; page++) {
      const res: { data: unknown; next: string | null } = await paystack(ctx, next ? `${base}&next=${encodeURIComponent(next)}` : base)
      for (const b of (res.data ?? []) as { code?: string; name?: string; type?: string; active?: boolean }[]) {
        if (b.code && b.name && b.type && b.active !== false) seen.set(b.code, { code: b.code, name: b.name, type: b.type })
      }
      next = res.next
      if (!next) break
    }
    return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name))
  },

  async resolveAccount(ctx, { bankCode, accountNumber }) {
    const { data } = await paystack(ctx, `/bank/resolve?account_number=${encodeURIComponent(accountNumber)}&bank_code=${encodeURIComponent(bankCode)}`)
    const accountName = (data as { account_name?: string } | null)?.account_name?.trim()
    if (!accountName) throw new PayoutError('Paystack did not return an account name', 'rejected')
    return { accountName }
  },

  async send(ctx, input) {
    // The recipient comes first and moves no money, so any failure here is a definite "nothing sent".
    let recipient: string | undefined
    try {
      const { data } = await paystack(ctx, '/transferrecipient', {
        type: input.bankType, name: input.accountName, account_number: input.accountNumber, bank_code: input.bankCode, currency: input.currency,
      })
      recipient = (data as { recipient_code?: string } | null)?.recipient_code
    } catch (e) {
      throw new PayoutError(e instanceof Error ? e.message : 'Could not create the recipient', 'rejected')
    }
    if (!recipient) throw new PayoutError('Paystack did not return a recipient', 'rejected')
    const { data } = await paystack(ctx, '/transfer', {
      source: 'balance', amount: Math.round(input.amount * 100), currency: input.currency, recipient, reference: input.reference, reason: input.reason,
    })
    return transferState(data as PaystackTransfer)
  },

  async finalize(ctx, code, otp) {
    const { data } = await paystack(ctx, '/transfer/finalize_transfer', { transfer_code: code, otp })
    return transferState(data as PaystackTransfer)
  },

  async check(ctx, reference) {
    try {
      const { data } = await paystack(ctx, `/transfer/verify/${encodeURIComponent(reference)}`)
      return transferState(data as PaystackTransfer)
    } catch (e) {
      if (e instanceof PayoutError && e.outcome === 'rejected' && (e.status === 404 || /not found/i.test(e.message))) return { status: 'not_found' }
      throw e
    }
  },
}

export const PAYOUT_PROVIDERS: PayoutProvider[] = [paystackPayouts]

export function payoutProvider(kind: string): PayoutProvider | undefined {
  return PAYOUT_PROVIDERS.find((p) => p.kind === kind)
}
