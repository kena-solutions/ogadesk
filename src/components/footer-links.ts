/** The footer entry whose label is the assistant's own name rather than a translation. */
export const ASSISTANT_LINK_KEY = 'assistant'

export type FooterLink = { key: string; href: string }
export type FooterColumn = { title: string; links: FooterLink[] }

/** The public footer's columns. `to` prefixes content pages that exist in every language. */
export function footerColumns(to: (path: string) => string, lang: string = 'en'): FooterColumn[] {
  const fr = lang === 'fr'
  return [
    { title: 'product', links: [
      { key: 'pricing', href: `${to('/')}#pricing` },
      // Labelled with the assistant's name (set by the platform admin), see SiteFooter.
      { key: ASSISTANT_LINK_KEY, href: '/solutions/ai-assistant' },
      { key: 'solutions', href: fr ? '/fr/solutions/crm-whatsapp' : '/solutions/whatsapp-crm' },
      { key: 'templates', href: '/templates' },
      { key: 'formTemplates', href: '/form-templates' },
      { key: 'linkGenerator', href: '/free-tools/whatsapp-link-generator' },
      { key: 'signupSync', href: '/solutions/sync-app-signups-to-crm' },
      { key: 'whatsappPricing', href: fr ? '/fr/solutions/tarifs-api-whatsapp-business' : '/solutions/whatsapp-business-api-pricing' },
      { key: 'costCalculator', href: '/free-tools/whatsapp-cost-calculator' },
      { key: 'apiDocs', href: '/docs' },
    ] },
    { title: 'resources', links: [
      { key: 'blog', href: to('/blog') },
      { key: 'help', href: to('/help') },
      { key: 'changelog', href: to('/changelog') },
      // The docs map for AI tools; plain text, the same in every language.
      { key: 'llms', href: '/llms.txt' },
      { key: 'compare', href: fr ? '/fr/compare' : '/compare' },
      { key: 'caseStudy', href: '/case-studies/ogadesk-crm' },
      { key: 'status', href: 'https://stats.uptimerobot.com/srN8TLp9NE' },
    ] },
    { title: 'company', links: [
      { key: 'talkToSales', href: `${to('/')}#sales` },
      { key: 'partner', href: '/partners' },
      { key: 'login', href: '/login' },
    ] },
    { title: 'legal', links: [
      { key: 'privacy', href: '/privacy' },
      { key: 'terms', href: '/terms' },
      { key: 'dataDeletion', href: '/data-deletion' },
      { key: 'antiSpam', href: '/anti-spam' },
    ] },
  ]
}
