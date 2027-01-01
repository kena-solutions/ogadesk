import type { ChannelId } from '@/lib/channels/registry'
import type { UseCase } from '@/lib/onboarding/options'

/**
 * Use-case gating: which workspace use cases (picked at onboarding, editable
 * in Settings) surface which feature. Every customer-visible feature -- a nav
 * item, dashboard widget, inbox/contact/bulk button -- gets an id here.
 * See .claude/skills/use-case-gating/SKILL.md.
 *
 * Rules (see isFeatureEnabled):
 *  - no use case picked (or still loading) => everything is shown;
 *  - a feature that is not listed here is always shown;
 *  - otherwise it is shown when at least one of its use cases is picked.
 * Hiding is cosmetic (nav, widgets, buttons): pages stay reachable by URL.
 */
const ALL: readonly UseCase[] = ['developer', 'support', 'sales', 'marketing']
const NON_DEV: readonly UseCase[] = ['support', 'sales', 'marketing']

export const featureUseCases = {
  // Navigation
  'nav.pipelines': ['sales', 'support'],
  'nav.forms': ALL, // developers embed forms, support uses them for intake
  'nav.templates': NON_DEV, // WhatsApp message templates: used by broadcasts, automations and flows
  'nav.broadcasts': ['marketing', 'sales'],
  'nav.automations': NON_DEV,
  'nav.aiAgents': NON_DEV,
  'nav.inbox': NON_DEV, // developers work through the API, not conversations
  'nav.flows': NON_DEV,
  'nav.integrations': NON_DEV, // channels, payments, calendar and API tools matter to every use case

  // Dashboard widgets
  'widget.replyQueue': ['support', 'sales'],
  'widget.pipeline': ['sales', 'support'],
  'widget.campaigns': ['marketing', 'sales'],
  'widget.kpis': NON_DEV,
  'widget.aiResults': NON_DEV,
  'widget.team': NON_DEV,
  'widget.activity': NON_DEV,
  'widget.sms': ALL, // SMS card: developers send texts through the API (shown only while the platform offers SMS)
  'widget.email': ALL, // Email card: developers send email through the API and SMTP
  'widget.transactionalSends': ALL, // SMS and Email cards: transactional results and recent sends
  'tile.inbox': NON_DEV, // attention tiles: waiting, unassigned, reply windows closing
  'setup.generic': NON_DEV, // contacts/template/teammate setup steps (WhatsApp is shown to everyone)
  'kpi.dealsWon': ['sales'],
  'kpi.broadcasts': ['marketing'],

  // Buttons / actions
  'action.createDeal': ['sales'],
  'action.createTicket': ['support'],
  'action.exportContacts': ALL, // download selected contacts as CSV / VCF
  'action.sendTemplate': ['marketing', 'sales'],
  'action.templateFieldPicker': NON_DEV, // fill a template's blanks from the contact when sending one (contact panel and inbox)
  'card.contactId': ALL, // the contact's ID at the bottom of the contact panel, for API calls
  'card.payoutDetails': ALL, // where a partner gets paid: bank details on the Partner program page
  'action.createFlow': NON_DEV,
  'action.createBroadcast': ['marketing', 'sales'],
  'action.emailCampaign': ['marketing', 'sales'], // email campaigns: the Email tab on Broadcasts and its wizard
  'action.emailAddressCheck': ['marketing', 'sales'], // the address check on an email campaign's review step
  'action.smsCampaign': ['marketing', 'sales'], // SMS campaigns: the SMS tab on Broadcasts and its wizard (shown only while the platform offers SMS)
  'action.scheduleBroadcast': ['marketing', 'sales'], // "Later" in the broadcast wizard, the Scheduled tab
  'action.recurringBroadcast': ['marketing', 'sales'], // "Repeat" in the broadcast wizard, the Repeating tab
  'action.recurringEmailCampaign': ['marketing', 'sales'], // "Repeat" in the email campaign wizard
  'action.recurringSmsCampaign': ['marketing', 'sales'], // "Repeat" in the SMS campaign wizard
  'action.smartVariables': ['marketing', 'sales'], // Date & time, business and rotating values, first name and "If empty, use" in the broadcast wizard
  'action.templateSmartValues': ['marketing', 'sales'], // Date & time, business and rotating values in the email and SMS template picker
  'action.templateApi': ['developer'], // the Use via API button inside the WhatsApp and SMS template editors (the Templates list shows it to everyone)
  'action.aiTools': NON_DEV, // AI agents tagging, ticketing and creating deals in chats
  'action.aiFollowups': NON_DEV, // AI agents nudging quiet customers
  'action.aiRouter': NON_DEV, // the Router (classifier) agent on the new-agent screen
  'action.faqImport': NON_DEV, // import FAQs from a file, web page or website into a Q&A source
  'action.knowledgeDedupe': NON_DEV, // "Find duplicates" in the knowledge library and the check before adding Q&A
  'action.aiAgentDraft': NON_DEV, // "Draft with AI" / "Edit with AI" for AI agents
  'action.knowledgeBulk': NON_DEV, // tick several knowledge sources to re-index or delete them
  'action.ogadeskTools': NON_DEV, // one-click "Add OgaDesk" tools for AI agents on the MCP server page
  'action.integrationActions': ['support', 'sales'], // Book now / Send payment link in the contact panel
  'action.aiAssistant': ALL, // the floating assistant button and Ctrl/Cmd+J

  'action.autoTagSuggestions': NON_DEV, // suggested tags on a chat's contact in the inbox, and "Suggest tags" in its tag menu

  'action.contactSummary': NON_DEV, // AI summary of a customer on the contact panel and contact tab
  'action.customerPromises': ['support', 'sales'], // dated customer promises found in chats, with reminders
  'action.sendFeedback': ALL, // account menu → Send feedback (our own feedback form)
  'action.supportChat': ALL, // floating button beside the assistant: live chat with OgaDesk support
  'card.notificationPrefs': ALL, // Your profile → Notifications (AI handoff, customer promises, performance emails)
  'email.performanceReport': ALL, // weekly and monthly summary to owners and admins; its sections follow their own features
  'card.autoTagging': NON_DEV, // the Auto-tagging card in Settings → Fields & tags
  'card.googleContacts': ['support', 'sales', 'marketing'], // Google Contacts sync on the Integrations page
  'card.conversions': ['marketing', 'sales'], // Meta / TikTok conversion feeds on the Integrations page
  'card.metaAds': ['marketing', 'sales'], // Meta Ads connection (Pages and ad accounts) on the Integrations page
  'nav.ads': ['marketing', 'sales'], // the Ads tab (campaigns, ads and their leads), once an ad account is connected
  'action.adsPause': ['marketing', 'sales'], // tick and pause / turn on campaigns, and the button on an ad's page
  'action.adsAi': ['marketing', 'sales'], // "Ask AI" about campaigns

  // Channel-specific surfaces; featureChannels below narrows them to workspaces on that channel
  'settings.whatsapp': ALL,
  'settings.email': ALL, // developers send transactional email too
  'settings.brandLibrary': ALL, // Brand Library: logo, colours, fonts and social links that emails start from (developers send email too)
  'settings.domains': ALL, // the business's own domains: Settings → Domains and a lead form's Custom domain tab
  'settings.branding': ALL, // the "Powered by OgaDesk" switch: emails, forms and chat
  'setup.whatsapp': ALL,
  'widget.whatsappHealth': ALL,
  'action.automationPersonalize': NON_DEV, // "Personalize" and variable chips on the Send message, buttons and list steps
  'action.automationAi': NON_DEV, // "Build with AI" beside the automation canvas
  'action.automationTemplateStep': NON_DEV, // "Send template" in the automation builder
  'form.whatsapp': ALL, // WhatsApp verification and welcome message on forms
  'form.welcomeEmail': ALL, // an email as a form's welcome message (the SMS option follows SMS availability)
  'form.liveChat': ALL, // website chat mode and starter template

  // Settings / onboarding
  'setup.developer': ['developer'], // API key and API docs steps in the setup checklist
} as const satisfies Record<string, readonly UseCase[]>

export type FeatureId = keyof typeof featureUseCases

/**
 * Channels a feature needs (any one of them), on top of its use cases. A feature
 * not listed here works on any channel. See src/lib/channels/registry.ts.
 */
export const featureChannels: Partial<Record<FeatureId, readonly ChannelId[]>> = {
  // WhatsApp, email and SMS templates share the page.
  'nav.templates': ['whatsapp', 'email'],
  'nav.broadcasts': ['whatsapp', 'email'],
  'widget.campaigns': ['whatsapp'],
  'widget.email': ['email'],
  'settings.brandLibrary': ['email'],
  'kpi.broadcasts': ['whatsapp'],
  'action.sendTemplate': ['whatsapp'],
  'action.templateFieldPicker': ['whatsapp'],
  'action.createBroadcast': ['whatsapp'],
  'action.emailCampaign': ['email'],
  'action.emailAddressCheck': ['email'],
  'action.scheduleBroadcast': ['whatsapp'],
  'action.recurringBroadcast': ['whatsapp'],
  'action.recurringEmailCampaign': ['email'],
  'action.smartVariables': ['whatsapp'],
  'action.automationTemplateStep': ['whatsapp'],
  'settings.whatsapp': ['whatsapp'],
  'settings.email': ['email'],
  'setup.whatsapp': ['whatsapp'],
  'widget.whatsappHealth': ['whatsapp'],
  'form.whatsapp': ['whatsapp'],
  'form.welcomeEmail': ['email'],
  'form.liveChat': ['web_chat'],
}

/** `channels` = what the workspace sees; null or omitted (still loading) does not hide anything. */
export function isFeatureEnabled(
  feature: FeatureId | undefined,
  useCases: readonly string[] | null | undefined,
  channels?: readonly string[] | null,
): boolean {
  if (!feature) return true
  const needs = featureChannels[feature]
  if (needs && channels && !needs.some((c) => channels.includes(c))) return false
  if (!useCases || useCases.length === 0) return true
  const wanted = featureUseCases[feature] as readonly string[] | undefined
  if (!wanted) return true
  return wanted.some((uc) => useCases.includes(uc))
}

/**
 * Which pipeline kinds a workspace cares about: sales-only sees deals,
 * support-only sees tickets, anything else (both, none, other use cases) sees all.
 * Returns null for "all".
 */
export function pipelineKindsFor(useCases: readonly string[] | null | undefined): ('sales' | 'support')[] | null {
  const sales = !!useCases?.includes('sales')
  const support = !!useCases?.includes('support')
  if (sales && !support) return ['sales']
  if (support && !sales) return ['support']
  return null
}
