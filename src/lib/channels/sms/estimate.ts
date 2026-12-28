import { findLinks, recipientVariables, renderLiquid, toLiquid } from '@/lib/campaigns/content'

import { sampleValues } from '@/lib/templates/variable-tags'

import { smsLength } from './segments'

// What one person's text looks like and how many parts it is. Pure, so the campaign form can use it as well.

/** A stop link is about this long (site, path and a 33-character token); the form uses it to count parts. */
export const STOP_LINK_PLACEHOLDER = 'x'.repeat(58)

/** A tracked link is about this long (site, /api/s/, a 31-character token and the link number). */
export const SHORT_LINK_PLACEHOLDER = 'x'.repeat(70)

/** Swaps each of the campaign's links in a text for its tracked short form. `make(i)` gives the short link for link i. */
export function trackLinks(text: string, links: string[], make: (index: number) => string): string {
  let out = text
  const order = links.map((url, i) => ({ url, i })).sort((a, b) => b.url.length - a.url.length)
  for (const { url, i } of order) out = out.split(url).join(`\u0000${i}\u0000`)
  return out.replace(/\u0000(\d+)\u0000/g, (_, i: string) => make(Number(i)))
}

/** What each text ends with, so the person can stop it. Every sender gets the link: nothing reads replies yet. */
export function smsFooter(stopLink: string): string {
  return `Stop: ${stopLink}`
}

/** One person's text: their details filled in, and the opt-out line added. `smart` holds the rich tags' values. */
export function buildSms(body: string, contact: { name?: string | null; email?: string | null; phone?: string | null }, stopLink: string, smart: Record<string, string> = {}): string {
  const text = renderLiquid(toLiquid(body, 'text'), { ...recipientVariables(contact, { t: '', unsubscribe_url: '' }), ...smart })
  return `${text.trim()}\n${smsFooter(stopLink)}`
}

/** Credits and parts of the text a typical person would get, for the form's estimate. */
export function estimate(body: string, creditsPerPart = 1) {
  const text = trackLinks(buildSms(body, { name: 'Wanjiru Kamau' }, STOP_LINK_PLACEHOLDER, sampleValues(body)), findLinks(body), () => SHORT_LINK_PLACEHOLDER)
  const { parts, encoding } = smsLength(text)
  return { parts, encoding, credits: parts * creditsPerPart }
}
