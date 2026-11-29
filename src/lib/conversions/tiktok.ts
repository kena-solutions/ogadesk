import { normalizeEmail, normalizePhone, sha256Hex } from './hash'
import { ConversionError, ConversionSkip, type ConversionInput, type Fetcher } from './types'

// TikTok Events API (CRM source): the lead / sale reported with hashed phone and email, plus the ttclid when the lead
// came through a web form from a TikTok ad. Needs at least one identifier.
const NAME = { lead: 'SubmitForm', purchase: 'Purchase' } as const

export async function buildTiktokEvent(i: ConversionInput) {
  const phone = normalizePhone(i.contact.phone)
  const email = normalizeEmail(i.contact.email)
  const ttclid = i.contact.ttclid
  if (!phone && !email && !ttclid) throw new ConversionSkip('No phone, email or TikTok click id on this contact, so TikTok cannot match it.')
  return {
    event: NAME[i.event],
    event_time: i.eventTime,
    event_id: i.eventId,
    user: {
      ...(phone ? { phone: await sha256Hex(phone) } : {}),
      ...(email ? { email: await sha256Hex(email) } : {}),
      ...(ttclid ? { ttclid } : {}),
    },
    ...(i.event === 'purchase' && i.value !== null ? { properties: { value: i.value, currency: i.currency ?? 'USD' } } : {}),
  }
}

export async function sendTiktokEvent(token: string, eventSetId: string, input: ConversionInput, opts: { testEventCode?: string | null } = {}, f: Fetcher = fetch): Promise<void> {
  const body = { event_source: 'crm', event_source_id: eventSetId, data: [await buildTiktokEvent(input)], ...(opts.testEventCode ? { test_event_code: opts.testEventCode } : {}) }
  let res: Response
  try {
    res = await f('https://business-api.tiktok.com/open_api/v1.3/event/track/', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'Access-Token': token },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    })
  } catch (e) {
    throw new ConversionError(`TikTok unreachable: ${e instanceof Error ? e.message : 'network error'}`, true)
  }
  const j = (await res.json().catch(() => null)) as { code?: number; message?: string } | null
  if (res.ok && (j?.code === undefined || j.code === 0)) return
  const auth = res.status === 401 || j?.code === 40104 || j?.code === 40105
  throw new ConversionError(`TikTok: ${j?.message ?? `HTTP ${res.status}`}`, res.status >= 500 || res.status === 429, auth)
}
