import type { Metadata } from 'next'

import { MarketingPageView } from '@/components/marketing/marketing-page-view'
import { getAssistantName } from '@/lib/ai/assistant-name'
import { BRAND_NAME } from '@/lib/brand'
import { assistantMarketingPage } from '@/lib/marketing/assistant-page'
import { pagePath } from '@/lib/marketing/route'
import { SITE_URL } from '@/lib/seo'

// Name comes from the platform admin's settings; re-rendered at most every 5 minutes.
export const revalidate = 300

export async function generateMetadata(): Promise<Metadata> {
  const page = assistantMarketingPage(await getAssistantName())
  const url = `${SITE_URL}${pagePath(page)}`
  const title = `${page.metaTitle} | ${BRAND_NAME}`
  return {
    title: { absolute: title },
    description: page.metaDescription,
    robots: { index: true, follow: true },
    alternates: { canonical: url },
    openGraph: { type: 'website', siteName: BRAND_NAME, title, description: page.metaDescription, url },
    twitter: { card: 'summary', title, description: page.metaDescription },
  }
}

export default async function Page() {
  return <MarketingPageView page={assistantMarketingPage(await getAssistantName())} />
}
