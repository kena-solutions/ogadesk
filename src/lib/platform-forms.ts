// OgaDesk's own use of OgaDesk: the forms and live chat built in our workspace, shown on the website and in the app.

import { LOCALES } from '@/i18n/locales'

export const PLATFORM_FORMS = {
  sales: '8b37e3aeac6a0f01',
  feedback: 'fbb58afe557a3c7c',
  supportChat: 'b197e3da47632246',
} as const

/** Where they are served from: the same address the embed code we hand out uses. */
export const PLATFORM_ORIGIN = 'https://ogadesk.com'
export const EMBED_SRC = `${PLATFORM_ORIGIN}/embed.js`

export interface Prefill {
  name?: string | null
  email?: string | null
  phone?: string | null
  /** The visitor id the form or chat knows this person by (see appVisitorId). */
  visitorId?: string | null
}

/** A form or the live chat, already filled in with what we know about the signed-in person. */
export function platformFrameUrl(kind: 'feedback' | 'supportChat', who: Prefill): string {
  const query = new URLSearchParams()
  if (who.name) query.set('name', who.name)
  if (who.email) query.set('email', who.email)
  if (who.phone) query.set('phone', who.phone)
  if (who.visitorId) query.set('ogvid', who.visitorId)
  const path = kind === 'supportChat' ? '/embed/chat/' : '/embed/f/'
  const q = query.toString()
  return `${PLATFORM_ORIGIN}${path}${PLATFORM_FORMS[kind]}${q ? `?${q}` : ''}`
}

const CHAT_KEYS = [`ogadesk:chat:${PLATFORM_FORMS.supportChat}`, `ogadesk:chatdraft:${PLATFORM_FORMS.supportChat}`]
const CHAT_USER_KEY = 'ogadesk:app-chat-user'

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

/** Forget our support chat on this device, so the next person using it does not see the conversation. */
export function clearSupportChat(store: Store): void {
  for (const k of CHAT_KEYS) store.removeItem(k)
}

/**
 * A secret, per-person id for the app's chat and feedback form, so two people sharing a browser are two contacts.
 * Random, not derived from the user id: whoever knows a visitor id can reopen its chat.
 */
export function appVisitorId(store: Store, userId: string, random: () => string = () => crypto.randomUUID()): string {
  const last = store.getItem(CHAT_USER_KEY)
  // Someone else was signed in here and their session ran out without a sign out.
  if (last && last !== userId) clearSupportChat(store)
  store.setItem(CHAT_USER_KEY, userId)
  const key = `ogadesk:app-vid:${userId}`
  let id = store.getItem(key)
  if (!id) {
    id = random()
    store.setItem(key, id)
  }
  return id
}

/** The website's pages. Never the app, sign in, or our customers' own forms and chats (/f, /embed). */
const SITE_SECTIONS = new Set([
  'anti-spam', 'blog', 'case-studies', 'changelog', 'compare', 'data-deletion', 'docs', 'form-templates', 'free-tools', 'help',
  'industries', 'partners', 'privacy', 'solutions', 'talk-to-sales', 'templates', 'terms', 'tools',
])

export function showsSiteChat(pathname: string | null): boolean {
  if (!pathname) return false
  const parts = pathname.split('/').filter(Boolean)
  if ((LOCALES as readonly string[]).includes(parts[0] ?? '')) parts.shift()
  return !parts.length || SITE_SECTIONS.has(parts[0]!)
}
