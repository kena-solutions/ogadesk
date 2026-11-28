// The starter forms shown on the public /form-templates gallery. What each one asks for mirrors
// src/lib/forms/templates.ts; each links to its long-form page in MARKETING_PAGES.

export interface FormType {
  id: string
  name: string
  tagline: string
  collects: string[]
  bestFor: string
  /** Slug of the /solutions page for this form. */
  solutionSlug: string
}

export const FORM_TYPES: FormType[] = [
  { id: 'contact', name: 'Contact us', tagline: 'Enquiries from your website, answered on WhatsApp.', collects: ['Phone', 'Name', 'Email (optional)', 'Message', 'Consent'], bestFor: 'Any business with a contact page', solutionSlug: 'whatsapp-contact-us-form' },
  { id: 'newsletter', name: 'Newsletter sign-up', tagline: 'Email sign-ups with a clear consent tick box.', collects: ['Phone', 'Name (optional)', 'Email', 'Consent'], bestFor: 'Blogs, shops and communities', solutionSlug: 'whatsapp-newsletter-signup-form' },
  { id: 'webinar', name: 'Webinar sign-up', tagline: 'Register people for a session and remind them on WhatsApp.', collects: ['Phone', 'Name', 'Email', 'Company', 'Consent'], bestFor: 'Webinars, classes and workshops', solutionSlug: 'webinar-registration-form' },
  { id: 'quote', name: 'Request a quote', tagline: 'Let buyers describe what they need before you price it.', collects: ['Phone', 'Name', 'Company', 'What they need', 'Consent'], bestFor: 'Service and B2B businesses', solutionSlug: 'request-a-quote-form' },
  { id: 'event', name: 'Event RSVP', tagline: 'A three-question form guests fill in seconds.', collects: ['Phone', 'Name', 'Consent'], bestFor: 'Launches, parties and open days', solutionSlug: 'event-rsvp-form' },
  { id: 'feedback', name: 'Take feedback', tagline: 'Ask what worked and what to improve, and keep it with the customer.', collects: ['Phone', 'Name (optional)', 'Message', 'Consent'], bestFor: 'Shops, clinics and restaurants', solutionSlug: 'customer-feedback-form' },
  { id: 'waitlist', name: 'Product waitlist', tagline: 'Build a launch list and tell everyone on launch day.', collects: ['Phone', 'Name', 'Email', 'Consent'], bestFor: 'New products and early access', solutionSlug: 'product-waitlist-form' },
  { id: 'sales', name: 'Talk to sales', tagline: 'Capture company and need, then route the lead to a person.', collects: ['Phone', 'Name', 'Email', 'Company', 'Message (optional)', 'Consent'], bestFor: 'Teams with a sales process', solutionSlug: 'talk-to-sales-form' },
  { id: 'support', name: 'WhatsApp chat button', tagline: 'A floating button that opens WhatsApp with the message ready.', collects: ['Phone', 'Name (optional)', 'Message'], bestFor: 'Websites that want quick questions', solutionSlug: 'whatsapp-chat-button-for-website' },
  { id: 'support_chat', name: 'Live chat', tagline: 'Chat on your own website, with an Online badge.', collects: ['Name', 'Phone (optional)', 'First message'], bestFor: 'Support and pre-sales on your site', solutionSlug: 'website-live-chat-widget' },
]
