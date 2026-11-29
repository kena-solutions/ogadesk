import { DEFAULT_LEAD_SOURCES, firstTouchPatch } from './lead-source'

/** Meta's `referral` object on the first message after a Click-to-WhatsApp ad / post tap. */
export interface InboundReferral {
  source_url?: string
  source_id?: string
  source_type?: string
  headline?: string
  body?: string
  media_type?: string
  ctwa_clid?: string
}

/**
 * First-touch source for a contact that just messaged us. Pure.
 *  - came from a Click-to-WhatsApp ad/post  -> "Click-to-WhatsApp ad" + campaign/ad ids
 *  - brand-new contact without a referral   -> "WhatsApp"
 *  - existing contact without a referral    -> nothing (we do not know where they came from)
 * Only empty columns are filled.
 */
export function inboundSourcePatch(
  contact: Record<string, unknown>,
  referral: InboundReferral | null | undefined,
  wasCreated: boolean,
  now: Date = new Date(),
): Record<string, string | null> {
  const hasReferral = !!referral && Object.values(referral).some((v) => typeof v === 'string' && v.trim() !== '')
  if (!hasReferral && !wasCreated) return {}
  return firstTouchPatch(
    contact,
    hasReferral
      ? {
          lead_source: DEFAULT_LEAD_SOURCES.ctwa,
          utm_source: referral?.source_type === 'post' ? 'whatsapp_post' : 'whatsapp_ad',
          utm_medium: 'click_to_whatsapp',
          // The ad / post id is the campaign identifier Meta gives us.
          utm_campaign: referral?.source_id,
          utm_content: referral?.headline,
          source_referrer: referral?.source_url,
        }
      : { lead_source: DEFAULT_LEAD_SOURCES.whatsapp },
    now,
  )
}

/**
 * The Click-to-WhatsApp click id to remember on the contact: only when the message carries one and the contact has none
 * yet (first touch wins, same as the other source columns). Null = nothing to write.
 */
export function ctwaClidToStore(contact: Record<string, unknown>, referral: InboundReferral | null | undefined): string | null {
  const id = typeof referral?.ctwa_clid === 'string' ? referral.ctwa_clid.trim().slice(0, 300) : ''
  if (!id) return null
  const current = contact.ctwa_clid
  return typeof current === 'string' && current.trim() !== '' ? null : id
}

const CLICK_ID_KEYS = ['ttclid', 'fbclid', 'fbc', 'fbp', 'gclid', 'msclkid'] as const

/** Web click ids from a form submission merged first-touch into what the contact already has. Null = nothing new. */
export function mergeClickIds(existing: unknown, incoming: Record<string, string> | null | undefined): Record<string, string> | null {
  const have = existing && typeof existing === 'object' && !Array.isArray(existing) ? (existing as Record<string, string>) : {}
  const next = { ...have }
  let changed = false
  for (const k of CLICK_ID_KEYS) {
    const v = typeof incoming?.[k] === 'string' ? incoming[k].trim().slice(0, 300) : ''
    if (v && !next[k]) {
      next[k] = v
      changed = true
    }
  }
  return changed ? next : null
}
