import { recipientVariables, renderLiquid, toLiquid } from '@/lib/campaigns/content'

import { smsLength } from './segments'

// What one person's text looks like and how many parts it is. Pure, so the campaign form can use it as well.

export type SenderKind = 'alphanumeric' | 'shortcode'

/** A stop link is about this long (site, path and a 33-character token); the form uses it to count parts. */
export const STOP_LINK_PLACEHOLDER = 'x'.repeat(58)

/** What each text ends with, so the person can stop it: a link on a one-way sender, "Reply STOP" on a shortcode. */
export function smsFooter(kind: SenderKind, stopLink: string): string {
  return kind === 'shortcode' ? 'Reply STOP to opt out' : `Stop: ${stopLink}`
}

/** One person's text: their name filled in, and the opt-out line added. */
export function buildSms(body: string, contact: { name?: string | null; email?: string | null; phone?: string | null }, kind: SenderKind, stopLink: string): string {
  const text = renderLiquid(toLiquid(body, 'text'), recipientVariables(contact, { t: '', unsubscribe_url: '' }))
  return `${text.trim()}\n${smsFooter(kind, stopLink)}`
}

/** Credits and parts of the text a typical person would get, for the form's estimate. */
export function estimate(body: string, kind: SenderKind, creditsPerPart = 1) {
  const { parts, encoding } = smsLength(buildSms(body, { name: 'Wanjiru Kamau' }, kind, STOP_LINK_PLACEHOLDER))
  return { parts, encoding, credits: parts * creditsPerPart }
}
