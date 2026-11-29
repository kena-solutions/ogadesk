import type { MarketingPage } from './pages'

// The in-app assistant's product page. Unlike the other marketing pages its content depends on a name the platform
// admin can change, so it is built at render time from getAssistantName() instead of living in MARKETING_PAGES.
// Keep claims to what the assistant really does.

export const ASSISTANT_PAGE_SLUG = 'ai-assistant'
export const ASSISTANT_PAGE_PATH = `/solutions/${ASSISTANT_PAGE_SLUG}`

export function assistantMarketingPage(name: string): MarketingPage {
  return {
    slug: ASSISTANT_PAGE_SLUG,
    kind: 'solutions',
    name: `${name}, your AI assistant`,
    metaTitle: `${name}: an AI assistant that sets up your WhatsApp CRM for you`,
    metaDescription: `Ask ${name} to create forms, set up AI agents, invite teammates and build automations in OgaDesk. It works with your permissions and asks before anything risky.`,
    eyebrow: `Meet ${name}`,
    h1: `${name} sets up your WhatsApp CRM while you talk`,
    lead: `Tell ${name} what you want, in your own words. It creates the form, builds the automation, invites the teammate or drafts the AI agent, then shows you exactly what it made.`,
    problems: [
      { title: 'Setup takes longer than the work', body: 'Forms, automations, pipelines and agents all take time to learn before they give anything back.' },
      { title: 'Nobody knows where things are', body: 'New teammates ask the same questions about settings and features, and the answers live in someone’s head.' },
      { title: 'Generic AI cannot touch your account', body: 'A chatbot outside your CRM can explain things, but you still have to click through every step yourself.' },
    ],
    features: [
      { title: 'It does the work, not just advice', body: `Ask ${name} to create a lead form, set up an AI agent, build a welcome automation or invite a teammate, and it is done in your workspace.` },
      { title: 'Acts with your permissions', body: 'It can only do what your role allows. A viewer can look things up; an admin can set things up. It never gets more access than you have.' },
      { title: 'Asks before anything risky', body: 'Sending to customers, deleting, inviting or removing people, turning something live and changing settings all wait for your Approve.' },
      { title: 'Made for how you use OgaDesk', body: 'Support, sales, marketing or developer: it adapts its suggestions and wording to the goals you picked for your workspace.' },
      { title: 'A record of every change', body: 'Everything the assistant changes is logged, so you can see what was done and by whom.' },
      { title: 'Connect your own AI too', body: 'Prefer Claude or another AI client? Connect it to your workspace from Settings and it can use the same tools.' },
    ],
    steps: [
      { title: 'Open the assistant', body: 'Press Ctrl or Cmd plus J anywhere in OgaDesk, or click the assistant button.' },
      { title: 'Say what you need', body: 'For example: create a lead capture form, or set up an AI agent for my shop.' },
      { title: 'Review and approve', body: 'See what it made, open it to fine-tune, and approve anything that reaches your customers.' },
    ],
    faq: [
      { question: `Is ${name} free?`, answer: 'Every workspace gets a small monthly trial so you can try it. Paid plans use their AI credits.' },
      { question: `Can ${name} message my customers by itself?`, answer: 'No. Anything that sends to customers waits for your approval first.' },
      { question: 'Can it see data from other workspaces?', answer: 'No. It only works inside the workspace you are signed in to, with your role’s permissions.' },
      { question: 'Which languages does it speak?', answer: 'It replies in the language you write in.' },
    ],
    related: ['whatsapp-crm', 'ai-whatsapp-auto-reply', 'whatsapp-contact-forms'],
  }
}
