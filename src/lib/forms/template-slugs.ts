// Client-safe list (templates.ts pulls in the server-side translator).
export const TEMPLATE_SLUGS = ['blank', 'contact', 'newsletter', 'webinar', 'quote', 'event', 'feedback', 'waitlist', 'sales', 'support', 'support_chat'] as const
export type TemplateSlug = (typeof TEMPLATE_SLUGS)[number]
