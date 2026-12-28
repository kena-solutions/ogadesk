// The kinds of email the AI writer offers, by category. Pure data, so the browser can import it too.

export const EMAIL_CATEGORIES = ['transactional', 'marketing', 'relationship'] as const
export type EmailCategory = (typeof EMAIL_CATEGORIES)[number]

export interface EmailKind {
  id: string
  category: EmailCategory
  /** What this kind of email is for; goes into the system prompt (English; the model answers in the language asked for). */
  brief: string
}

export const EMAIL_KINDS: EmailKind[] = [
  { id: 'otp', category: 'transactional', brief: 'A one-time verification code email. Very short. The code stands out on its own line; say how long it is valid and that the reader must never share it. No marketing.' },
  { id: 'order_confirmation', category: 'transactional', brief: 'An order confirmation. Thank the customer, show a clear summary area for order number, items, total and delivery, and one button to view the order.' },
  { id: 'receipt', category: 'transactional', brief: 'A payment receipt or invoice notice. Plain and trustworthy: what was paid, when, reference number, and how to get help.' },
  { id: 'shipping_update', category: 'transactional', brief: 'A shipping or delivery update. Say what changed, the expected date and one button to track the parcel.' },
  { id: 'password_reset', category: 'transactional', brief: 'A password reset email. Short; one button to choose a new password, say the link expires, and say to ignore the email if they did not ask.' },
  { id: 'appointment_reminder', category: 'transactional', brief: 'An appointment reminder with the date, time and place, and buttons or text to confirm or reschedule.' },
  { id: 'newsletter', category: 'marketing', brief: 'A newsletter with a short intro, two or three sections each with a heading, and a closing line. Easy to skim.' },
  { id: 'promotion', category: 'marketing', brief: 'A promotion or sale. A strong headline, the offer and its deadline, one clear button. Persuasive but honest.' },
  { id: 'product_launch', category: 'marketing', brief: 'A new product or feature launch: what it is, three benefits, and one button to learn more.' },
  { id: 'event_invite', category: 'marketing', brief: 'An event invitation: what, when, where, why attend, and one button to register.' },
  { id: 'abandoned_cart', category: 'marketing', brief: 'A reminder that the customer left items in their cart. Friendly, no pressure, one button to return to the cart.' },
  { id: 'announcement', category: 'marketing', brief: 'An announcement of company news. Headline, what it means for the reader, one button for details.' },
  { id: 'welcome', category: 'relationship', brief: 'A welcome email for a new customer or subscriber: warm thanks and three simple first steps, one button to get started.' },
  { id: 'thank_you', category: 'relationship', brief: 'A thank-you email after a purchase or visit. Sincere and short.' },
  { id: 'feedback', category: 'relationship', brief: 'A request for feedback. Explain why it matters, say how long it takes and give one button to answer.' },
  { id: 'win_back', category: 'relationship', brief: 'A win-back email to a customer who has gone quiet. Friendly, say what is new, one button to come back.' },
  { id: 'birthday', category: 'relationship', brief: 'A birthday or anniversary greeting, warm and personal, with an optional small gift or offer.' },
]

export const kindOf = (id: unknown): EmailKind | null => EMAIL_KINDS.find((k) => k.id === id) ?? null

export const MAX_PROMPT = 2000
