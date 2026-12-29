import type { Metadata } from 'next'
import { getLocale, getTranslations } from 'next-intl/server'
import Link from 'next/link'

import { SiteBanner } from '@/components/announcements/site-banner'
import { BrandLogo } from '@/components/brand-logo'
import { SiteFooter } from '@/components/site-footer'
import { isLocale } from '@/i18n/locales'
import { BRAND_NAME } from '@/lib/brand'
import { PLATFORM_FORMS } from '@/lib/platform-forms'
import { localizedPath } from '@/lib/seo'

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('TalkToSales')
  return { title: t('title'), description: t('subtitle', { brand: BRAND_NAME }), alternates: { canonical: '/talk-to-sales' }, robots: { index: true, follow: true } }
}

/** Our own "talk to sales" form, embedded with the code any customer would paste (the script comes from SiteChat). */
export default async function TalkToSalesPage() {
  const raw = await getLocale()
  const locale = isLocale(raw) ? raw : 'en'
  const t = await getTranslations('TalkToSales')
  return (
    <div className="bg-background text-foreground min-h-screen">
      <SiteBanner />
      <header className="mx-auto flex max-w-3xl items-center justify-between px-4 py-5 sm:px-6">
        <Link href={localizedPath(locale, '/')} aria-label={BRAND_NAME}>
          <BrandLogo className="text-lg" markClassName="h-9 w-9" />
        </Link>
      </header>
      <main className="mx-auto max-w-xl px-4 pb-20 sm:px-6">
        <h1 className="text-center text-3xl font-bold tracking-tight">{t('title')}</h1>
        <p className="text-muted-foreground mt-3 text-center">{t('subtitle', { brand: BRAND_NAME })}</p>
        <div className="mt-8" data-ogadesk-form={PLATFORM_FORMS.sales} />
      </main>
      <SiteFooter />
    </div>
  )
}
