import type { MarketingPage } from './pages'

// One long-form page per starter form, written from what the form builder really ships
// (src/lib/forms/templates.ts). Keep claims to what the product does.

const COMMON_FEATURES: MarketingPage['features'] = [
  { title: 'Link, QR code and embed', body: 'Share the form as a link, print a QR code, or paste it into your website.' },
  { title: 'Source on every lead', body: 'Each answer becomes a contact that shows which form it came from.' },
  { title: 'Tag, assign and notify', body: 'Tag new leads, assign them to a person or share them round-robin, and choose who gets a notification.' },
  { title: 'Your own thank-you', body: 'Show a message, send people to a web page, or open a WhatsApp chat right after they submit.' },
]

const STEPS: MarketingPage['steps'] = [
  { title: 'Start from the template', body: 'Pick it when you create a form and rename it. Change any question you like.' },
  { title: 'Share it', body: 'Copy the link, print the QR code or embed it on your site, then publish.' },
  { title: 'Follow up on WhatsApp', body: 'New leads appear in your contacts and inbox, ready for your team.' },
]

const form = (p: {
  slug: string
  name: string
  metaTitle: string
  metaDescription: string
  eyebrow: string
  h1: string
  lead: string
  problems: MarketingPage['problems']
  features: MarketingPage['features']
  faq: MarketingPage['faq']
  related: string[]
}): MarketingPage => ({
  kind: 'solutions',
  ...p,
  features: [...p.features, ...COMMON_FEATURES],
  steps: STEPS,
  related: [...p.related, 'whatsapp-contact-forms'],
})

export const FORM_PAGES: MarketingPage[] = [
  form({
    slug: 'whatsapp-contact-us-form',
    name: 'Contact us form',
    metaTitle: 'Contact us form for WhatsApp',
    metaDescription: 'A contact us form that sends every enquiry to your WhatsApp inbox with the sender’s details. Start from a ready template, free to try.',
    eyebrow: 'Contact us form',
    h1: 'A contact us form that lands in your WhatsApp inbox',
    lead: 'Replace the email address on your contact page with a form that asks for a phone number, name, email and message. Every enquiry becomes a contact your team can answer on WhatsApp.',
    problems: [
      { title: 'Enquiries get lost in email', body: 'A shared mailbox is slow to check, and replies go out from different people with no history.' },
      { title: 'No number to follow up on', body: 'A message with no phone number means you wait for the customer to write again.' },
      { title: 'Nobody owns the reply', body: 'Without assignment, everyone assumes someone else answered.' },
    ],
    features: [
      { title: 'The questions people expect', body: 'Phone number, name, email, message and a consent tick box, ready to edit.' },
      { title: 'Custom fields', body: 'Add questions such as order number or branch and save the answer on the contact.' },
    ],
    faq: [
      { question: 'What does the contact us template ask for?', answer: 'Phone number, name, email (optional), a message and consent to be contacted on WhatsApp. You can add, remove or reorder questions.' },
      { question: 'Can I put it on my website?', answer: 'Yes. Embed it with one script line or an iframe, or link to it from a button.' },
      { question: 'Who sees the enquiries?', answer: 'The people you choose are notified, and the lead is assigned to a person or shared round-robin if you set that up.' },
    ],
    related: ['whatsapp-crm', 'shared-whatsapp-inbox'],
  }),
  form({
    slug: 'whatsapp-newsletter-signup-form',
    name: 'Newsletter sign-up form',
    metaTitle: 'Newsletter sign-up form with consent',
    metaDescription: 'Collect email and phone sign-ups with a clear consent tick box and keep every subscriber as a tagged contact. Ready-made template, free to start.',
    eyebrow: 'Newsletter form',
    h1: 'A newsletter sign-up form that keeps consent on record',
    lead: 'Collect an email, an optional name and the phone number for WhatsApp updates, with a consent tick box people must accept. Every subscriber is a contact you can tag and message later.',
    problems: [
      { title: 'Sign-ups sit in a spreadsheet', body: 'A list you cannot filter or message from is just a file.' },
      { title: 'Unclear permission', body: 'If you cannot show that someone agreed, you should not message them.' },
      { title: 'Subscribers are not grouped', body: 'Without a tag you cannot tell newsletter readers from customers.' },
    ],
    features: [
      { title: 'Consent built in', body: 'A required tick box with wording you control, saved with the contact.' },
      { title: 'Tag every subscriber', body: 'Add a tag such as newsletter so you can find and message the group later.' },
    ],
    faq: [
      { question: 'What does the newsletter template ask for?', answer: 'Phone number, name (optional), email (required) and a consent tick box.' },
      { question: 'Can I message subscribers on WhatsApp?', answer: 'Only people who agreed to hear from you. Business-started messages use a template that Meta has approved.' },
      { question: 'Can I change the consent wording?', answer: 'Yes. Edit the tick box text to match what you really send.' },
    ],
    related: ['whatsapp-broadcast', 'whatsapp-crm'],
  }),
  form({
    slug: 'webinar-registration-form',
    name: 'Webinar sign-up form',
    metaTitle: 'Webinar registration form for WhatsApp',
    metaDescription: 'Register people for a webinar or class with name, email and company, then remind them on WhatsApp. Start from a ready form, free to try.',
    eyebrow: 'Webinar sign-up',
    h1: 'A webinar registration form that fills your contact list',
    lead: 'Ask for name, email, company and a phone number, and every registrant becomes a tagged contact. Send the join details and a reminder on WhatsApp instead of hoping an email gets opened.',
    problems: [
      { title: 'Registrants forget the date', body: 'Emails get buried, and people miss the session they signed up for.' },
      { title: 'You do not know who they are', body: 'A name and email alone do not tell you which company to follow up with.' },
      { title: 'Registrations are scattered', body: 'Different tools for sign-up and follow-up leave gaps.' },
    ],
    features: [
      { title: 'Company and email included', body: 'The template asks for phone, name, email, company and consent, so sales can follow up with context.' },
      { title: 'One tag per event', body: 'Tag registrants with the event name to message just that group.' },
    ],
    faq: [
      { question: 'What does the webinar template ask for?', answer: 'Phone number, name, email, company and a consent tick box. Edit any of them.' },
      { question: 'Can I send reminders?', answer: 'Yes, with an approved WhatsApp template through a broadcast or an automation, to people who agreed to hear from you.' },
      { question: 'Does it work for classes and workshops?', answer: 'Yes. Rename the form and change the questions to fit.' },
    ],
    related: ['whatsapp-broadcast', 'whatsapp-automations'],
  }),
  form({
    slug: 'request-a-quote-form',
    name: 'Request a quote form',
    metaTitle: 'Request a quote form for WhatsApp',
    metaDescription: 'Let customers describe what they need and send it straight to your team with their phone number. Ready-made quote request form, free to start.',
    eyebrow: 'Quote request form',
    h1: 'A request a quote form that goes straight to your sales team',
    lead: 'Ask for the company, what the customer needs and a phone number, then answer with a quote on WhatsApp. The request lands as a contact you can move through a pipeline.',
    problems: [
      { title: 'Vague requests', body: 'A one-line message rarely tells you enough to price a job.' },
      { title: 'Slow first reply', body: 'Quotes go to the first person who sees the email, or to nobody.' },
      { title: 'Requests never become deals', body: 'Without a pipeline you cannot see which quotes are still open.' },
    ],
    features: [
      { title: 'Company and requirements', body: 'The template asks for phone, name, company, a required message and consent.' },
      { title: 'Assign to a salesperson', body: 'Send each request to a named person or share them round-robin.' },
    ],
    faq: [
      { question: 'What does the quote template ask for?', answer: 'Phone number, name, company, what they need (required) and a consent tick box.' },
      { question: 'Can I track the quote after the form?', answer: 'Yes. Add the contact to a pipeline and follow the deal from the same place as the chat.' },
      { question: 'Can I ask for a budget or a file?', answer: 'You can add custom fields for extra questions such as budget.' },
    ],
    related: ['whatsapp-crm', 'shared-whatsapp-inbox'],
  }),
  form({
    slug: 'event-rsvp-form',
    name: 'Event RSVP form',
    metaTitle: 'Event RSVP form for WhatsApp',
    metaDescription: 'A short RSVP form that asks only for name, phone and consent so guests answer in seconds, then keep them in the loop on WhatsApp.',
    eyebrow: 'Event RSVP',
    h1: 'An event RSVP form guests can fill in seconds',
    lead: 'Keep it short: a name, a phone number and a consent tick box. Share the link in a message or print the QR code on the invitation, then update everyone on WhatsApp.',
    problems: [
      { title: 'Long forms put guests off', body: 'Every extra question loses people on a phone.' },
      { title: 'RSVPs come in by chat, call and note', body: 'Counting yes answers across places is slow and error-prone.' },
      { title: 'Last-minute changes miss people', body: 'Without a list you cannot tell everyone the venue changed.' },
    ],
    features: [
      { title: 'Three questions', body: 'Name, phone number and consent. Add more only if you need them.' },
      { title: 'A list you can message', body: 'Each guest is a tagged contact, so you can send one update to all of them.' },
    ],
    faq: [
      { question: 'What does the RSVP template ask for?', answer: 'Phone number, name and a consent tick box.' },
      { question: 'Can guests scan a QR code?', answer: 'Yes. Print the QR code on invitations or signs and it opens the form.' },
      { question: 'Can I see how many responded?', answer: 'The form’s results show submissions, and the tag lists every guest in your contacts.' },
    ],
    related: ['whatsapp-broadcast', 'whatsapp-automations'],
  }),
  form({
    slug: 'customer-feedback-form',
    name: 'Customer feedback form',
    metaTitle: 'Customer feedback form for WhatsApp',
    metaDescription: 'Collect customer feedback with a short form, keep each reply with the contact, and follow up on WhatsApp. Ready-made template, free to try.',
    eyebrow: 'Feedback form',
    h1: 'A customer feedback form that keeps replies with the customer',
    lead: 'Ask what worked and what did not, with an optional name and a phone number so you can reply. Each answer is saved on the contact, so the next conversation starts with context.',
    problems: [
      { title: 'Feedback lives in screenshots', body: 'Comments sent in chat or by email are hard to collect and compare.' },
      { title: 'No way to reply', body: 'Anonymous feedback cannot be thanked or followed up.' },
      { title: 'Unhappy customers go unnoticed', body: 'Without a notification, a bad review waits days for an answer.' },
    ],
    features: [
      { title: 'Open comments', body: 'A required message box lets people say it in their own words.' },
      { title: 'Alert the team', body: 'Notify admins and agents, or only selected people, when feedback arrives.' },
    ],
    faq: [
      { question: 'What does the feedback template ask for?', answer: 'Phone number, name (optional), a required message and a consent tick box.' },
      { question: 'Can I add a rating?', answer: 'You can add a custom field for a score. The template itself starts with an open message.' },
      { question: 'Can I reply to the customer?', answer: 'Yes. Each submission is a contact, so reply in the shared inbox.' },
    ],
    related: ['shared-whatsapp-inbox', 'whatsapp-crm'],
  }),
  form({
    slug: 'product-waitlist-form',
    name: 'Product waitlist form',
    metaTitle: 'Product waitlist form with WhatsApp',
    metaDescription: 'Build a launch list with a waitlist form that collects name, email and phone, then tell everyone on WhatsApp the day you launch.',
    eyebrow: 'Waitlist form',
    h1: 'A product waitlist form for your launch day',
    lead: 'Collect a name, an email and a phone number from people who want your new product. When you launch, message the whole list at once on WhatsApp.',
    problems: [
      { title: 'Interest fades before launch', body: 'People who ask to be told rarely remember to come back.' },
      { title: 'A list you cannot reach', body: 'Emails without a second channel often go unread.' },
      { title: 'No sense of demand', body: 'Without a count you cannot tell how many people are waiting.' },
    ],
    features: [
      { title: 'Name, email and phone', body: 'The template asks for all three, plus a consent tick box.' },
      { title: 'One waitlist tag', body: 'Tag everyone and see the size of the list in your contacts.' },
    ],
    faq: [
      { question: 'What does the waitlist template ask for?', answer: 'Phone number, name, email (required) and a consent tick box.' },
      { question: 'How do I announce the launch?', answer: 'Send a broadcast with an approved template to the waitlist tag, to people who agreed to hear from you.' },
      { question: 'Can I use it before the product exists?', answer: 'Yes. Rename the form and edit the thank-you message to match your launch.' },
    ],
    related: ['whatsapp-broadcast', 'whatsapp-crm'],
  }),
  form({
    slug: 'talk-to-sales-form',
    name: 'Talk to sales form',
    metaTitle: 'Talk to sales form for WhatsApp',
    metaDescription: 'A talk to sales form that captures company, email and what a buyer needs, then routes the lead to your team on WhatsApp. Free to start.',
    eyebrow: 'Talk to sales',
    h1: 'A talk to sales form that routes buyers to the right person',
    lead: 'Capture the buyer’s name, company, email, phone number and a note about what they need. The lead is assigned and your salesperson is notified, so the first reply is fast.',
    problems: [
      { title: 'Hot leads wait', body: 'Interested buyers cool off while a request sits in a shared inbox.' },
      { title: 'Reps ask the same questions', body: 'Without company and need up front, the first call is a questionnaire.' },
      { title: 'No owner', body: 'When nobody is named, nobody follows up.' },
    ],
    features: [
      { title: 'Everything sales asks first', body: 'Phone, name, email (required), company, a message and consent.' },
      { title: 'Qualify with points', body: 'Give answers points and mark leads under a threshold as not qualified.' },
    ],
    faq: [
      { question: 'What does the talk to sales template ask for?', answer: 'Phone number, name, email (required), company, an optional message and a consent tick box.' },
      { question: 'Can I assign leads automatically?', answer: 'Yes. Assign to one person, or share leads round-robin across your team.' },
      { question: 'Can I add the lead to a pipeline?', answer: 'Yes. Move the contact into a pipeline and follow the deal next to the chat.' },
    ],
    related: ['whatsapp-crm', 'whatsapp-automations'],
  }),
  {
    slug: 'whatsapp-chat-button-for-website',
    kind: 'solutions',
    name: 'WhatsApp chat button',
    metaTitle: 'WhatsApp chat button for your website',
    metaDescription: 'Add a floating chat button to your website that opens WhatsApp with the visitor’s name and message already filled in. Free to start.',
    eyebrow: 'WhatsApp button',
    h1: 'A WhatsApp chat button for your website',
    lead: 'A floating button asks for a phone number, a name and a message, saves the visitor as a contact, then opens WhatsApp with the message ready to send. Add it with one line of code.',
    problems: [
      { title: 'Visitors leave without asking', body: 'A contact page is a lot of effort for a quick question.' },
      { title: 'A plain wa.me link loses the lead', body: 'You get a chat, but no record of where the person came from.' },
      { title: 'Nobody knows it is there', body: 'A button hidden in the footer is rarely clicked.' },
    ],
    features: [
      { title: 'One script line', body: 'Paste the line into your site and the button appears.' },
      { title: 'Choose where it shows', body: 'Pick the corner, the label, a greeting, and show it on all pages or only some, on desktop, mobile or both.' },
      { title: 'Lead saved first', body: 'The visitor is saved as a contact before WhatsApp opens, so the lead is never lost.' },
      { title: 'Prefilled message', body: 'The chat opens with the visitor’s name and message already typed.' },
    ],
    steps: [
      { title: 'Create a support button', body: 'Choose WhatsApp when you create a form and set the label and greeting.' },
      { title: 'Paste one line on your site', body: 'Copy the script line from Share and publish.' },
      { title: 'Answer in the inbox', body: 'Visitors arrive as contacts and conversations your team can reply to.' },
    ],
    faq: [
      { question: 'Does it need a developer?', answer: 'No. It is one script line you paste into your site or tag manager.' },
      { question: 'What if I want chat on the site itself?', answer: 'Use the live chat option, which keeps the conversation on your website with an Online badge.' },
      { question: 'Can I change how it looks?', answer: 'Yes. Set the corner, label, greeting and when it appears.' },
    ],
    related: ['website-live-chat-widget', 'whatsapp-crm', 'whatsapp-contact-forms'],
  },
]
