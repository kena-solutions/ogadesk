import { META_GRAPH_VERSION } from '@/lib/ads/meta'
import { ConversionError, ConversionSkip, type ConversionInput, type Fetcher } from './types'

// Meta Conversions API for Click-to-WhatsApp (business messaging): tells Meta which ad-started chat became a lead / a
// sale, matched on the ctwa_clid Meta put in the first message's referral. Docs: Conversions API for Business Messaging.
const NAME = { lead: 'Lead', purchase: 'Purchase' } as const

export function buildMetaEvent(i: ConversionInput) {
  if (!i.contact.ctwaClid) throw new ConversionSkip('No Click-to-WhatsApp click id on this contact, so Meta cannot match it.')
  if (!i.wabaId) throw new ConversionSkip('No WhatsApp business account id to report against.')
  return {
    event_name: NAME[i.event],
    event_time: i.eventTime,
    event_id: i.eventId,
    action_source: 'business_messaging',
    messaging_channel: 'whatsapp',
    user_data: { whatsapp_business_account_id: i.wabaId, ctwa_clid: i.contact.ctwaClid },
    ...(i.event === 'purchase' && i.value !== null ? { custom_data: { value: i.value, currency: i.currency ?? 'USD' } } : {}),
  }
}

export async function sendMetaEvent(token: string, datasetId: string, input: ConversionInput, opts: { testEventCode?: string | null } = {}, f: Fetcher = fetch): Promise<void> {
  const body = { data: [buildMetaEvent(input)], ...(opts.testEventCode ? { test_event_code: opts.testEventCode } : {}), access_token: token }
  let res: Response
  try {
    res = await f(`https://graph.facebook.com/${META_GRAPH_VERSION}/${encodeURIComponent(datasetId)}/events`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    })
  } catch (e) {
    throw new ConversionError(`Meta unreachable: ${e instanceof Error ? e.message : 'network error'}`, true)
  }
  const j = (await res.json().catch(() => null)) as { error?: { message?: string; code?: number }; events_received?: number } | null
  if (res.ok && !j?.error) return
  const auth = res.status === 401 || j?.error?.code === 190
  throw new ConversionError(`Meta: ${j?.error?.message ?? `HTTP ${res.status}`}`, res.status >= 500 || res.status === 429, auth)
}
